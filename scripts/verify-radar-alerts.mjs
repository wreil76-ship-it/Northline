// Real local API and mobile browser, synthetic accounts only.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";

const dir = await mkdtemp(join(tmpdir(), "giver-follower-alerts-"));
const db = new PGlite(join(dir, "db"));
const ids = {}, tokens = {};
const handles = ["viewer", "publicactor", "legacyactor", "privateactor", "newactor", "deniedactor", "mutedactor", "blockedactor", "suspendedactor", "ineligibleactor", "otheractor", "deletedactor"];
try {
  await db.exec("create table schema_migrations (name text primary key)");
  for (const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()) {
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[name]);
  }
  for (const handle of handles) {
    ids[handle] = randomUUID();
    tokens[handle] = randomBytes(32).toString("base64url");
    await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,suspended,created_at,age_band,age_declared_at,notifications_seen_at,follower_notifications_seen_at) values($1,$2,$3,$4,'fixture-only',$5,$6,now()-interval '48 hours',$7,now()-interval '2 days',now()-interval '1 day',now()-interval '1 day')",
      [ids[handle],handle,handle.toUpperCase(),handle+"@fixture.invalid",handle==="privateactor"?"approved":"public",
       handle==="suspendedactor",handle==="ineligibleactor"?"ineligible":"adult"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[ids[handle],createHash("sha256").update(tokens[handle]).digest("hex")]);
  }
  await db.query("insert into follows(follower_id,followee_id,status) values($1,$2,'accepted')",[ids.legacyactor,ids.viewer]);
  for (const handle of ["blockedactor","suspendedactor","ineligibleactor","deletedactor"]) {
    await db.query("insert into follows(follower_id,followee_id,status,alert_id,alerted_at) values($1,$2,'accepted',$3,now())",
      [ids[handle],ids.viewer,randomUUID()]);
  }
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[ids.viewer,ids.blockedactor]);
  await db.query("delete from users where id = $1",[ids.deletedactor]);
} finally { await db.close(); }
const socket = createServer();
await new Promise(done=>socket.listen(0,"127.0.0.1",done));
const port=socket.address().port;
await new Promise(done=>socket.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env, DATA_DIR:dir, PORT:String(port), NEXT_TELEMETRY_DISABLED:"1", GIVER_APNS_ENABLED:"0",
  GIVER_ADULT_ELIGIBILITY:"0", PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="";app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const delay=ms=>new Promise(done=>setTimeout(done,ms));
const csrf = randomBytes(32).toString("base64url");
async function req(actor,path,method="GET",body,expected=200) {
  const headers={origin:base,"sec-fetch-site":"same-origin"};
  if (actor) headers.cookie="nl_session="+tokens[actor]+"; nl_csrf="+csrf;
  if (method!=="GET") headers["x-csrf-token"]=csrf;
  if (body) headers["content-type"]="application/json";
  const res=await fetch(base+path,{method,headers,body:body&&JSON.stringify(body)});
  const json=await res.json();
  assert.equal(res.status,expected,method+" "+path+": "+JSON.stringify(json));
  assert.match(res.headers.get("cache-control"),/no-store/);
  return json;
}
const relate=(actor,target,action,expected=200)=>req(actor,"/api/users/"+target+"/relate","POST",{action},expected);
const inbox=()=>req("viewer","/api/notifications?followers=1");
const unread=async()=> (await req("viewer","/api/notifications?followers=1&unread=1")).unread;
const counts=(items,expected)=>assert.equal(items.filter(n=>n.kind==="follower").length,expected);
let browser;
try {
  let healthy=false;
  for(let n=0;n<150;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await delay(200);}
  assert.ok(healthy);
  const profile=()=>req("viewer","/api/users/publicactor");
  const radarInbox=()=>req("viewer","/api/notifications?followers=1&radar=1");
  const alerts=async()=> (await radarInbox()).items.filter(n=>n.kind==="radar");
  const post=(who,body,extra={})=>req(who,"/api/posts","POST",{body,...extra},201);
  await req(null,"/api/users/publicactor/relate","POST",{action:"radar-on"},401);
  await relate("viewer","publicactor","radar-on",403);
  await relate("viewer","privateactor","follow");
  await relate("viewer","privateactor","radar-on",403);
  await relate("viewer","publicactor","follow");
  const first=await post("publicactor","Before radar");
  assert.equal((await profile()).profile.radar,false);
  if(process.env.PLAYWRIGHT_DRIVER_PATH){
    const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
    browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await context.addCookies([{name:"nl_session",value:tokens.viewer,url:base},{name:"nl_csrf",value:csrf,url:base}]);
    await context.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    const page=await context.newPage();await page.goto(base+"/u/publicactor");
    await page.getByRole("button",{name:"Turn on new post alerts"}).tap();
    await page.getByRole("button",{name:"Turn off new post alerts"}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Turn off new post alerts"}).getAttribute("aria-pressed"),"true");
    await context.close();
  }else await relate("viewer","publicactor","radar-on");
  assert.equal((await profile()).profile.radar,true);
  assert.equal((await req("otheractor","/api/users/publicactor")).profile.radar,false);
  assert.equal((await alerts()).length,0);
  const next=await post("publicactor","A new Radar post");
  let all=await alerts();assert.equal(all.length,1);assert.equal(all[0].postId,next.post.id);assert.equal(all[0].actorProfile.id,ids.publicactor);
  await relate("viewer","publicactor","radar-on"); // idempotent, preserves alert
  assert.equal((await alerts()).length,1);
  const reply=await post("publicactor","A reply, not a new post",{replyToId:first.post.id});
  assert.equal((await alerts()).length,1);
  assert.equal((await req("viewer","/api/notifications?followers=1")).items.filter(n=>n.kind==="radar").length,0);
  const before=await radarInbox();
  await req("viewer","/api/notifications?followers=1","POST",{through:before.through});
  assert.equal((await alerts())[0].unread,true);
  await req("viewer","/api/notifications?followers=1&radar=1","POST",{through:(await radarInbox()).through});
  assert.equal((await alerts())[0].unread,false);
  assert.ok((await req("viewer","/api/export")).following.some(f=>f.handle==="publicactor"&&f.radar_since));
  await relate("viewer","publicactor","radar-off");
  assert.equal((await alerts()).length,0);
  await relate("viewer","publicactor","radar-on");
  await relate("viewer","publicactor","mute");
  assert.equal((await profile()).profile.radar,false);
  await relate("viewer","publicactor","unmute");
  await post("publicactor","After mute and unmute");
  assert.equal((await alerts()).length,0);
  await relate("viewer","publicactor","radar-on");
  await relate("viewer","publicactor","unfollow");
  await relate("viewer","publicactor","follow");
  assert.equal((await profile()).profile.radar,false);
  await relate("viewer","publicactor","radar-on");
  await relate("viewer","publicactor","block");
  assert.equal((await alerts()).length,0);
  console.log("Radar checks passed: explicit opt-in, private/pending eligibility, mobile toggle, no retroactive alerts, mute/unfollow/block and legacy read cursor.");
} catch(error) {
  console.error(log.split("\n").slice(-30).join("\n"));
  throw error;
} finally {
  if(browser) await browser.close();
  app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),delay(2000)]);
  if(app.exitCode===null) app.kill("SIGKILL");
  await rm(dir,{recursive:true,force:true});
}
