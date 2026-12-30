// Isolated local database and browser: no production accounts or outside messages.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
const browserRequire = createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH ?? ".", "package.json"));
const { chromium } = browserRequire("playwright");

const dir = await mkdtemp(join(tmpdir(), "giver-discovery-fixtures-"));
const db = new PGlite(join(dir, "db"));
const fixtures = {};
const token = randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(token).digest("hex");

try {
  await db.exec("create table schema_migrations (name text primary key)");
  for (const name of (await readdir("migrations")).filter(n => n.endsWith(".sql")).sort()) {
    await db.exec(await readFile(join("migrations", name), "utf8"));
    await db.query("insert into schema_migrations (name) values ($1)", [name]);
  }
  async function user(handle, opts = {}) {
    const id = randomUUID();
    fixtures[handle] = id;
    await db.query(`insert into users(id,handle,display_name,email,password_hash,province,visibility,search_indexable,suspended,created_at,role)
      values ($1,$2,$3,$4,'fixture-not-a-real-hash',$5,$6,$7,$8,now()-($9::int * interval '1 hour'),$10)`,
      [id, handle, handle.toUpperCase(), handle+"@fixture.invalid", opts.location ?? "Ontario, Canada",
        opts.visibility ?? "public", opts.indexable ?? true, opts.suspended ?? false, opts.age ?? 48, opts.role ?? "user"]);
    return id;
  }
  async function post(handle, tag, opts = {}) {
    const id = randomUUID();
    await db.query(`insert into posts(id,author_id,body,province,hidden,removed,pii_flags,reply_to_id,quote_of_id,created_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()-($10::int * interval '1 hour'))`,
      [id,fixtures[handle],opts.body ?? ("Fixture " + handle + " #" + tag),opts.location ?? "Ontario, Canada",
        opts.hidden ?? false, opts.removed ?? false, opts.pii ?? [],opts.reply ?? null,opts.quote ?? null,opts.age ?? 1]);
    await db.query("insert into hashtags(tag) values ($1) on conflict do nothing",[tag]);
    await db.query("insert into post_hashtags(post_id,tag) values ($1,$2)",[id,tag]);
    return id;
  }
  await user("viewer", {role: "moderator"});
  await db.query("insert into sessions(user_id,token_hash) values ($1,$2)", [fixtures.viewer, hash]);
  for (const handle of ["alpha","bravo","charlie","repeatposter","blockone","blocktwo","muteduser","piiuser","hiddenuser","removeduser","staleuser","replyuser","quoteuser","keyworduser"]) await user(handle);
  await user("privatemember", {visibility:"approved"});
  await user("suppressed", {suspended:true});
  await user("unindexed", {indexable:false});
  await user("newmember", {age:1});
  await user("noncanadian", {location:"Boston, USA"});
  await user("relocated", {location:"Boston, USA"});
  const original = await post("alpha","maple");
  await post("bravo","maple");
  await post("charlie","maple");
  await post("alpha","maplesyrup");
  for (let n=0;n<5;n++) await post("repeatposter","spamtrend",{body:"Repeated #"+"spamtrend"+" "+n});
  for (const handle of ["blockone","blocktwo","muteduser","privatemember","suppressed","unindexed","newmember","relocated"]) await post(handle,"maple");
  await post("noncanadian","maple",{location:"Boston, USA"});
  await post("piiuser","maple",{pii:["personal information"]});
  await post("hiddenuser","maple",{hidden:true});
  await post("removeduser","maple",{removed:true});
  await post("staleuser","maple",{age:200});
  await post("replyuser","maple",{reply:original});
  await post("quoteuser","maple",{quote:original});
  await post("keyworduser","maple",{body:"Muted phrase #"+"maple"});
  await post("alpha","fragile"); await post("bravo","fragile"); await post("blockone","fragile");
  await db.query("insert into blocks(blocker_id,blocked_id) values ($1,$2),($3,$1)",[fixtures.viewer,fixtures.blockone,fixtures.blocktwo]);
  await db.query("insert into mutes(muter_id,muted_id) values ($1,$2)",[fixtures.viewer,fixtures.muteduser]);
  await db.query("insert into muted_keywords(user_id,phrase) values ($1,$2)",[fixtures.viewer,"Muted phrase"]);
  await db.query("insert into follows(follower_id,followee_id,status) values ($1,$2,'accepted'),($1,$3,'accepted'),($1,$4,'pending')",
    [fixtures.viewer,fixtures.charlie,fixtures.privatemember,fixtures.repeatposter]);
} finally { await db.close(); }

const socket = createServer();
await new Promise(done => socket.listen(0,"127.0.0.1",done));
const port = socket.address().port;
await new Promise(done => socket.close(done));
const base = "http://127.0.0.1:"+port;
const env = {...process.env, DATA_DIR:dir, PORT:String(port), NEXT_TELEMETRY_DISABLED:"1", GIVER_APNS_ENABLED:"0", PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for (const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY"]) delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="";
app.stdout.on("data", x=>log+=x); app.stderr.on("data", x=>log+=x);
const pause=ms=>new Promise(done=>setTimeout(done,ms));
let browser;
try {
  let healthy=false;
  for(let n=0;n<100;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await pause(200);}
  assert.ok(healthy,"Isolated server did not start");
  const jar = new Map([["nl_session",token]]);
  async function call(path, method="GET", body) {
    const headers = {origin:base,"sec-fetch-site":"same-origin",cookie:[...jar].map(x=>x.join("=")).join("; ")};
    if(method!=="GET") headers["x-csrf-token"]=decodeURIComponent(jar.get("nl_csrf")??"");
    if(body)headers["content-type"]="application/json";
    const response=await fetch(base+path,{method,headers,body:body?JSON.stringify(body):undefined});
    for (const cookie of response.headers.getSetCookie()) {
      const [name,...value]=cookie.split(";")[0].split("="); jar.set(name,value.join("="));
    }
    return {status:response.status,data:await response.json(),cache:response.headers.get("cache-control")};
  }
  assert.equal((await fetch(base+"/api/discovery")).status,401);
  assert.equal((await fetch(base+"/api/discovery?topic=maple")).status,401);
  const d=await call("/api/discovery");
  assert.equal(d.status,200);
  assert.match(d.cache,/private, no-store/);
  assert.deepEqual(d.data.tags,[{tag:"maple"}]);
  assert.deepEqual(d.data.people.map(p=>p.handle).sort(),["alpha","bravo"]);
  for (const p of d.data.people) assert.deepEqual(Object.keys(p).sort(),["id","handle","displayName","founderBadge","avatarColor","avatarUrl"].sort());
  assert.deepEqual((await call("/api/trending")).data.tags,[{tag:"maple",uses:3}]);
  const topic=await call("/api/discovery?topic=maple");
  assert.equal(topic.status,200);
  assert.match(topic.cache,/no-store/);
  assert.deepEqual(topic.data.posts.map(p=>p.author.handle).sort(),["alpha","bravo","charlie"]);
  assert.equal((await call("/api/discovery?topic=maple&topic=spamtrend")).status,400);
  assert.equal((await call("/api/discovery?topic=%25")).status,400);
  assert.deepEqual((await call("/api/discovery?topic=unknown")).data.posts,[]);
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,deviceScaleFactor:1});
  await context.addCookies([{name:"nl_session",value:token,url:base}]);
  const page=await context.newPage();
  await page.goto(base+"/");
  const homeChips=page.locator(".chips").filter({has:page.getByRole("button",{name:"🇨🇦 Canada only",exact:true})});
  await homeChips.getByRole("button",{name:"Trending",exact:true}).waitFor({timeout:30000});
  assert.deepEqual(await homeChips.getByRole("button").allTextContents(),["Anywhere","🇨🇦 Canada only","🛖 Cabins","Trending News","Trending","Location"]);
  await homeChips.getByRole("button",{name:"Trending",exact:true}).click();
  await page.waitForURL("**/search");
  await page.getByRole("heading",{name:"Discover Canada 🇨🇦"}).waitFor({timeout:30000});
  const section=page.getByRole("region",{name:"Discover Canada"});
  await section.getByRole("link",{name:"#maple",exact:true}).click();
  await page.getByText("Canadian topic · #maple").waitFor();
  await page.getByText("Fixture alpha #maple",{exact:true}).waitFor();
  assert.equal(await page.getByText("Fixture privatemember #maple",{exact:true}).count(),0);
  await page.getByRole("button",{name:"Explore Canada",exact:true}).click();
  await section.locator('a[href="/u/alpha"]').click();
  await page.waitForURL("**/u/alpha");
  await context.close();
  await call("/api/me");
  assert.equal((await call("/api/users/alpha/relate","POST",{action:"block"})).status,200);
  const after=await call("/api/discovery");
  assert.deepEqual(after.data.tags,[]);
  assert.deepEqual(after.data.people.map(p=>p.handle),["bravo"]);
  assert.deepEqual((await call("/api/discovery?topic=maple")).data.posts.map(p=>p.author.handle).sort(),["bravo","charlie"]);
  console.log("Discovery API and mobile Search navigation: privacy, distinct-account threshold, exact tags, current blocks and minimal suggestions passed.");
} catch(error){ console.error(log.slice(-6000)); throw error; }
finally { if(browser) await browser.close(); app.kill("SIGTERM"); await new Promise(resolve=>{if(app.exitCode!==null)resolve();else app.once("exit",resolve);}); await rm(dir,{recursive:true,force:true}); }
