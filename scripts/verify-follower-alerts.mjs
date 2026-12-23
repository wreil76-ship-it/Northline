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
  await req(null,"/api/notifications?followers=1","GET",undefined,401);
  await req("ineligibleactor","/api/notifications?followers=1","GET",undefined,403);
  assert.deepEqual((await inbox()).items,[]); // old follows and restricted actors excluded
  await relate("publicactor","viewer","follow");
  const first=await inbox(), follower=first.items[0];
  assert.equal(first.items.length,1);assert.equal(follower.kind,"follower");
  assert.equal(follower.postId,null);assert.equal(follower.handle,"publicactor");
  assert.equal(follower.actorProfile.id,ids.publicactor);assert.equal(follower.unread,true);
  assert.equal(await unread(),1);
  assert.equal((await req("otheractor","/api/notifications?followers=1")).items.length,0);
  // Legacy clients may not decode null post IDs; do not clear unseen follows.
  const legacy=await req("viewer","/api/notifications");
  assert.deepEqual(legacy.items,[]);
  assert.equal((await req("viewer","/api/notifications?unread=1")).unread,0);
  await req("viewer","/api/notifications","POST",{through:legacy.through});
  assert.equal(await unread(),1);
  await relate("publicactor","viewer","follow");
  assert.equal((await inbox()).items[0].id,follower.id);
  assert.equal(await unread(),1);
  // A private follower's identity must not be exposed.
  await relate("privateactor","viewer","follow");
  const hidden=(await inbox()).items.find(n=>!n.handle);
  assert.equal(hidden.kind,"follower");assert.equal(hidden.postId,null);
  assert.equal(hidden.actorProfile,null);assert.equal(hidden.displayName,"A member");
  assert.equal(hidden.avatarUrl,null);assert.ok(!JSON.stringify(hidden).includes(ids.privateactor));
  assert.ok(!JSON.stringify(hidden).toLowerCase().includes("privateactor"));
  await req("viewer","/api/me","PATCH",{visibility:"approved"});
  assert.equal((await relate("newactor","viewer","follow")).status,"pending");
  counts((await inbox()).items,2);
  await relate("deniedactor","viewer","follow");
  await relate("viewer","deniedactor","deny");
  counts((await inbox()).items,2);
  const beforeApproval=await inbox();
  await relate("viewer","newactor","approve");
  const approved=(await inbox()).items.find(n=>n.handle==="newactor");
  assert(approved);assert.equal(approved.kind,"follower");assert.ok(approved.unread);
  await req("viewer","/api/notifications?followers=1","POST",{through:beforeApproval.through});
  assert.equal(await unread(),1);
  await relate("viewer","newactor","approve",404);
  assert.equal((await inbox()).items.filter(n=>n.handle==="newactor").length,1);
  await req("viewer","/api/me","PATCH",{visibility:"public"});
  await relate("viewer","mutedactor","mute");
  await relate("mutedactor","viewer","follow");
  assert.ok(!(await inbox()).items.some(n=>n.handle==="mutedactor"));
  await relate("viewer","mutedactor","unmute");
  assert.ok((await inbox()).items.some(n=>n.handle==="mutedactor"));
  await relate("viewer","mutedactor","block");
  assert.ok(!(await inbox()).items.some(n=>n.handle==="mutedactor"));
  await relate("blockedactor","viewer","follow",404);
  if(process.env.PLAYWRIGHT_DRIVER_PATH){
    const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
    browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
    await context.addCookies([{name:"nl_session",value:tokens.viewer,url:base},{name:"nl_csrf",value:csrf,url:base}]);
    await context.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    const page=await context.newPage();await page.goto(base+"/notifications");
    const list=page.locator(".notifications-list");await list.waitFor({timeout:30000});
    assert.equal(await list.locator("li").count(),3);
    const publicRow=list.locator("li").filter({hasText:"PUBLICACTOR"});
    assert.equal(await publicRow.getByRole("link",{name:"Open follower profile for @publicactor"}).getAttribute("href"),"/u/publicactor");
    assert.equal(await list.locator("li").filter({hasText:"A member"}).locator("a").count(),0);
    assert.equal(await list.locator("a[href^='/p/']").count(),0);
    await publicRow.getByRole("link",{name:"Open follower profile for @publicactor"}).tap();
    await page.waitForURL("**/u/publicactor");
    await page.goBack();await list.waitFor();
    await page.getByRole("button",{name:"Mark all as read"}).click();
    await page.getByRole("status").filter({hasText:"Notifications marked as read."}).waitFor();
    assert.equal(await unread(),0);
    await context.close();
  } else {
    await req("viewer","/api/notifications?followers=1","POST",{through:(await inbox()).through});
  }
  assert.equal(await unread(),0);
  await relate("publicactor","viewer","unfollow");
  assert.ok(!(await inbox()).items.some(n=>n.handle==="publicactor"));
  await relate("publicactor","viewer","follow");
  assert.ok(!(await inbox()).items.some(n=>n.handle==="publicactor"));
  assert.equal(await unread(),0);
  assert.equal((await req("viewer","/api/export")).profile.follower_notifications_seen_at!==undefined,true);
  console.log("Follower alert checks passed: new acceptances only, legacy-safe inbox, privacy, mute/block/age, no spam and navigation.");
} catch(error) {
  console.error(log.split("\n").slice(-30).join("\n"));
  throw error;
} finally {
  if(browser) await browser.close();
  app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),delay(2000)]);
  if(app.exitCode===null) app.kill("SIGKILL");
  await rm(dir,{recursive:true,force:true});
}
