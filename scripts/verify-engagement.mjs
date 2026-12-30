import assert from "node:assert/strict";
import { hashPassword } from "../src/lib/crypto.ts";
const fixturePassword = randomBytes(12).toString("base64url")+"A1";
const fixtureHash = await hashPassword(fixturePassword);
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash, createHmac } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { classifyEngagementSample, engagementFeature } from "../src/lib/engagement-types.ts";
assert.deepEqual(classifyEngagementSample(-1,60,"visit"),{advanced:true,visit:true,active:false});
assert.deepEqual(classifyEngagementSample(60,60,"minute"),{advanced:false,visit:false,active:false});
assert.deepEqual(classifyEngagementSample(60,89,"minute"),{advanced:true,visit:false,active:true});
assert.deepEqual(classifyEngagementSample(60,90,"visit"),{advanced:true,visit:true,active:false});
assert.equal(engagementFeature("/cabins/private-cabin"),"cabins");
for(const path of ["/messages","/notifications","/settings","/admin","/safety","/u/example","/p/example"])assert.equal(engagementFeature(path),null);

const home=await mkdtemp(join(tmpdir(),"giver-engagement-test-"));
const db=new PGlite(join(home,"db"));
const ids={}, tokens={}, names=["owner","mod","member1","member2","member3","member4","member5","browser","decliner"];
const today=new Date().toISOString().slice(0,10);
const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
const older=new Date(Date.now()-3*86400000).toISOString().slice(0,10);
const oldTotal=new Date(Date.now()-91*86400000).toISOString().slice(0,10);
try {
  await db.exec("create table schema_migrations(name text primary key)");
  for(const fname of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",fname),"utf8"));
    await db.query("insert into schema_migrations values($1)",[fname]);
  }
  for(const name of names){
    ids[name]=randomUUID();tokens[name]=randomBytes(32).toString("base64url");
    await db.query("insert into users(id,handle,display_name,email,password_hash,role,created_at,age_band,age_declared_at) values($1,$2,$2,$3,$5,$4,now()-interval '3 days','adult',now())",[ids[name],name,name+"@example.invalid",name==="mod"?"moderator":"user",fixtureHash]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[ids[name],createHash("sha256").update(tokens[name]).digest("hex")]);
  }
  const salt=randomBytes(32).toString("hex");
  await db.query("insert into engagement_salts values($1,$2),($3,$4)",[yesterday,salt,older,"expired"]);
  await db.query("insert into engagement_presence(day,token,last_minute) values($1,$2,12),($3,'expired',12)",[yesterday,createHmac("sha256",salt).update(ids.member1).digest("hex"),older]);
  await db.query("insert into engagement_daily(day,members,active_minutes) values($1,1,1),($2,5,5)",[yesterday,oldTotal]);
} finally {await db.close();}

const listener=createServer();
await new Promise(r=>listener.listen(0,"127.0.0.1",r));
const port=listener.address().port;
await new Promise(r=>listener.close(r));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:home,PORT:String(port),ADMIN_HANDLES:"owner",NEXT_TELEMETRY_DISABLED:"1",GIVER_ADULT_ELIGIBILITY:"0",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const k of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","GIVER_APNS_PRIVATE_KEY","RESEND_API_KEY","GIPHY_WEB_KEY"])delete env[k];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let logs="";app.stdout.on("data",x=>logs+=x);app.stderr.on("data",x=>logs+=x);
const csrf=randomBytes(32).toString("base64url");
async function req(actor,path,method="GET",body,expected=200,extra={},withCsrf=true) {
  const headers={origin:base,"sec-fetch-site":"same-origin",cookie:(actor?"nl_session="+tokens[actor]+"; ":"")+"nl_csrf="+csrf,...extra};
  if(method!=="GET" && withCsrf)headers["x-csrf-token"]=csrf;
  if(body!==undefined)headers["content-type"]="application/json";
  const res=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  let content;try{content=await res.json();}catch{content={};}
  assert.equal(res.status,expected,method+" "+path+" "+JSON.stringify(content));
  assert.match(res.headers.get("cache-control")??"",/no-store/);
  return content;
}
const sample=(kind="visit",feature="home")=>({kind,feature,consented:true});
const summary=async()=>req("owner","/api/admin/engagement");
const day=async()=>{const s=await summary();return s.days.find(x=>x.day===today);};
let browser;let success=false;
try {
  let ready=false;
  for(let i=0;i<120;i++){try{ready=(await fetch(base+"/api/health")).ok;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,300));}
  assert.ok(ready,logs);
  await req(null,"/api/admin/engagement","GET",undefined,401);
  await req("mod","/api/admin/engagement","GET",undefined,403);
  await req("member1","/api/admin/engagement","GET",undefined,403);
  await req(null,"/api/engagement","POST",sample(),401);
  await req("member1","/api/engagement","POST",sample(),403,{},false);
  await req("member1","/api/engagement","POST",{...sample(),consented:false},400);
  await req("member1","/api/engagement","POST",{...sample(),path:"/messages/private"},400);
  await req("member1","/api/engagement","POST",sample("visit","messages"),400);
  await req("member1","/api/engagement","POST",sample(),200,{"sec-gpc":"1"});
  await req("member1","/api/engagement","POST",sample(),200,{"dnt":"1"});
  assert.equal((await day()).members,0);
  await Promise.all([1,2,3].map(()=>req("member1","/api/engagement","POST",sample())));
  let row=await day();assert.equal(row.members,1);assert.equal(row.returnedYesterday,null);assert.equal(row.averageActiveMinutes,null);
  for(const name of ["member2","member3","member4","member5"]) {
    await req(name,"/api/engagement","POST",sample("minute"));
  }
  row=await day();assert.equal(row.members,5);assert.equal(row.returnedYesterday,1);assert.equal(row.visits,5);
  // At most one minute per member/minute, irrespective of tabs.
  const before=await summary();
  await Promise.all([1,2,3].map(()=>req("member5","/api/engagement","POST",sample("minute"))));
  row=await day();assert.equal(row.members,5);assert.equal(row.visits,5);
  assert.ok(row.averageActiveMinutes>=0.8 && row.averageActiveMinutes<=1);
  assert.equal(row.averageVisitMinutes,row.averageActiveMinutes);
  const overview=await summary();assert.equal(overview.days.length,14);
  // Small feature totals are suppressed; if a fifth sample is counted the
  // response can include Home, but it can never expose per-member data.
  assert.ok(overview.features.every(x=>x.feature==="home" && x.activeMinutes>=5));
  assert.ok(!JSON.stringify(overview).includes(ids.member1));
  assert.deepEqual(Object.keys(overview).sort(),["days","features","minimumCohort"]);
  const own=await req("member1","/api/export");
  assert.equal(own.optionalUsagePresence.length,2);
  assert.ok(own.optionalUsagePresence.every(x=>Object.keys(x).sort().join(",")==="day,last_observed_utc_minute"));
  const other=await req("member2","/api/export");
  assert.deepEqual(other.optionalUsagePresence.map(x=>x.day),[today]);
  
  if(process.env.PLAYWRIGHT_DRIVER_PATH){
    const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
    browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
    async function browserActor(name){
      const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
      await ctx.addCookies([{name:"nl_session",value:tokens[name],url:base},{name:"nl_csrf",value:csrf,url:base}]);
      const page=await ctx.newPage();const pings=[];
      page.on("request",r=>{if(r.url()===base+"/api/engagement")pings.push(r.postDataJSON());});
      await page.goto(base+"/");
      return {ctx,page,pings};
    }
    const decliner=await browserActor("decliner");
    await decliner.page.getByRole("button",{name:"No thanks",exact:true}).click();
    assert.equal(decliner.pings.length,0);
    await decliner.page.reload();
    await decliner.page.getByRole("textbox",{name:"Write a post",exact:true}).click({timeout:15000});
    await decliner.page.getByRole("button",{name:"Full Send",exact:true}).first().waitFor({timeout:15000});
    assert.equal(decliner.pings.length,0);
    await decliner.ctx.close();
    const b=await browserActor("browser");
    await b.page.getByRole("button",{name:"Allow usage totals",exact:true}).waitFor({timeout:15000});
    assert.equal(b.pings.length,0);
    const first=b.page.waitForResponse(r=>r.url()===base+"/api/engagement" && r.ok());
    await b.page.getByRole("button",{name:"Allow usage totals",exact:true}).click();await first;
    assert.deepEqual(b.pings[0],sample());
    await b.page.goto(base+"/settings");
    await b.page.getByRole("button",{name:"Do not include me",exact:true}).click();
    const before=b.pings.length;
    await b.page.goto(base+"/");
    await b.page.waitForLoadState("networkidle");
    assert.equal(b.pings.length,before);
    await b.ctx.close();
    const admin=await browserActor("owner");
    await admin.page.goto(base+"/admin");
    await admin.page.getByRole("heading",{name:"Community engagement",exact:true}).waitFor();
    await admin.page.getByText("Today's active members",{exact:true}).waitFor();
    await admin.ctx.close();
  }
  await req("member1","/api/account","DELETE",{password:fixturePassword,confirmed:true});
  assert.ok((await day()).members>=5); // anonymous totals remain, member code removed.
  success=true;
  console.log("Engagement: consent, role boundaries, CSRF, privacy signals, aggregation, duplicate suppression, own export, deletion and optional mobile browser passed.");
} catch(error){console.error(logs.slice(-12000));throw error;} finally {
  await browser?.close();
  app.kill("SIGTERM");
  await new Promise(r=>{if(app.exitCode!==null)return r();app.once("exit",r);setTimeout(()=>{app.kill("SIGKILL");r();},4000).unref();});
  const check=new PGlite(join(home,"db"));
  try{
    const rows=(await check.query("select day::text from engagement_salts order by day")).rows;
    assert.ok(rows.every(x=>x.day>=yesterday));
    assert.equal((await check.query("select 1 from engagement_daily where day=$1",[oldTotal])).rows.length,0);
    const salts=(await check.query("select day::text,salt from engagement_salts")).rows;
    if(success)for(const salt of salts)assert.equal((await check.query("select 1 from engagement_presence where day=$1 and token=$2",[salt.day,createHmac("sha256",salt.salt).update(ids.member1).digest("hex")])).rows.length,0);
  }finally{await check.close();await rm(home,{recursive:true,force:true});}
}
