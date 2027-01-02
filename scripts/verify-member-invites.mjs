// Real local production website, disposable PGlite database, synthetic members only.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash,scryptSync } from "node:crypto";
import { mkdtemp,readdir,readFile,rm,mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";

const requireBrowser=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=requireBrowser("playwright");
const dir=await mkdtemp(join(tmpdir(),"giver-invites-"));
const pw="Synthetic-Invite-Only-47A!", salt=randomBytes(16), hash=scryptSync(pw,salt,64,{N:16384,r:8,p:1});
const passwordHash=`scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
const ownerId=randomUUID(),ownerHandle="inviteowner",ownerName="Synthetic Invite Owner",ownerToken=randomBytes(32).toString("base64url");
const limitedId=randomUUID(),limitedToken=randomBytes(32).toString("base64url");
const db=new PGlite(join(dir,"db"));
try{
  await db.exec("create table schema_migrations(name text primary key)");
  for(const file of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",file),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[file]);
  }
  for(const [id,handle,name,band,token] of [
    [ownerId,ownerHandle,ownerName,"adult",ownerToken],
    [limitedId,"restrictedinvite","Restricted synthetic member","ineligible",limitedToken],
  ]){
    await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,age_band,age_declared_at) values($1,$2,$3,$4,$5,'approved',$6,now())",[id,handle,name,handle+"@fixture.invalid",passwordHash,band]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
  }
}finally{await db.close();}
const socket=createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));const port=socket.address().port;await new Promise(r=>socket.close(r));
const base="http://127.0.0.1:"+port,env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:ownerHandle,GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"1",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",TRUST_PROXY:"1"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log=""; app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let index=10;
function jar(token){
  return{ip:"192.0.2."+(index++),cookies:new Map(token?[["nl_session",token]]:[])};
}
async function call(j,path,method="GET",body,override={}){
  const headers=new Headers({origin:base,"sec-fetch-site":"same-origin","x-forwarded-for":j.ip,...override});
  if(j.cookies.size)headers.set("cookie",[...j.cookies].map(([k,v])=>k+"="+v).join("; "));
  if(method!=="GET"&&!headers.has("x-csrf-token"))headers.set("x-csrf-token",j.cookies.get("nl_csrf")??"");
  if(body!==undefined)headers.set("content-type","application/json");
  const response=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  for(const c of response.headers.getSetCookie()){
    const [pair]=c.split(";"),split=pair.indexOf("=");
    if(/; Max-Age=0(?:;|$)/i.test(c))j.cookies.delete(pair.slice(0,split));
    else j.cookies.set(pair.slice(0,split),pair.slice(split+1));
  }
  return {status:response.status,data:await response.json(),cache:response.headers.get("cache-control")};
}
const member=(handle,extra={})=>({handle,email:handle+"@fixture.invalid",displayName:handle,password:pw,eligibility:"adult",...extra});
const signup=(j,handle,extra={})=>call(j,"/api/auth/signup","POST",member(handle,extra));
const summary=j=>call(j,"/api/invites");
const linkCode=url=>new URL(url).hash.slice("#invite=".length);
const credit=(code)=>({creditInvite:true,inviteCode:code});
const owner=jar(ownerToken);
let browser;
try{
  let healthy=false;for(let i=0;i<100;i++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await delay(200);}assert.ok(healthy,"isolated server healthy");
  assert.equal((await summary(jar())).status,401);
  assert.equal((await summary(jar(limitedToken))).status,403);
  assert.equal((await call(owner,"/api/me")).data.user.handle,ownerHandle);
  assert.equal((await summary(owner)).data.link,null,"GET does not create a link");
  const missingCsrf=jar(ownerToken);
  assert.equal((await call(missingCsrf,"/api/invites","POST")).status,403);
  assert.equal((await call(owner,"/api/invites","POST",{}, {origin:"https://other.invalid"})).status,403);
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
  async function mobile(){
    const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,serviceWorkers:"block",extraHTTPHeaders:{"x-forwarded-for":"192.0.2."+(index++)}});
    await ctx.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    return ctx;
  }
  const inviter=await mobile();
  await inviter.grantPermissions(["clipboard-read","clipboard-write"],{origin:base});
  await inviter.addCookies([{name:"nl_session",value:ownerToken,url:base}]);
  const page=await inviter.newPage();
  await page.goto(base);
  await page.getByRole("button",{name:"Account menu for "+ownerName,exact:true}).filter({visible:true}).click();
  await page.getByRole("link",{name:"Invite friends",exact:true}).filter({visible:true}).click();
  await page.getByRole("button",{name:"Create invite link",exact:true}).click();
  await page.getByRole("button",{name:"Copy invite link",exact:true}).waitFor();
  const link=await page.getByLabel("Your invite link").inputValue();
  assert.match(link,/^https:\/\/joingiver\.ca\/#invite=[A-Za-z0-9_-]{43}$/);
  const code=linkCode(link);
  assert(!link.includes(ownerHandle)&&!link.includes(ownerId));
  await page.getByRole("button",{name:"Copy invite link",exact:true}).click();
  await page.getByText("Invite link copied.",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),link);
  const both=await Promise.all([call(owner,"/api/invites","POST",{userId:limitedId}),call(owner,"/api/invites","POST")]);
  for(const r of both){assert.equal(r.status,200);assert.equal(r.data.link,link);assert.equal(r.data.membersJoined,0);assert.match(r.cache,/no-store/);}
  assert.equal((await summary(owner)).data.link,link);
  for(let attempt=0;attempt<5;attempt++)assert.equal((await call(owner,"/api/invites","POST")).status,200);
  assert.equal((await call(owner,"/api/invites","POST")).status,429);
  const other=jar();assert.equal((await signup(other,"otherinviter")).status,200);
  const otherLink=(await call(other,"/api/invites","POST")).data.link;assert.notEqual(otherLink,link);
  assert.deepEqual((await call(other,"/api/invites?userId="+ownerId)).data,{link:otherLink,membersJoined:0,joinedWithInvite:false});
  const otherProfile=(await call(other,"/api/users/"+ownerHandle)).data;
  assert(!JSON.stringify(otherProfile).includes(code)&&!JSON.stringify(otherProfile).includes("membersJoined"));
  const localInvite=base+new URL(link).hash;
  async function browserSignup(handle,accept){
    const context=await mobile(),p=await context.newPage(),urls=[],signupPayloads=[];
    p.on("request",request=>{urls.push(request.url());if(request.url().endsWith("/api/auth/signup")&&request.method()==="POST")signupPayloads.push(request.postDataJSON());});
    await p.goto(localInvite);await p.getByRole("heading",{name:"Create an account",exact:true}).waitFor();
    await p.getByLabel("I am under 18").check();
    assert.equal(await p.getByRole("button",{name:"Sign up",exact:true}).isDisabled(),true);
    assert.equal(await p.getByLabel("Give the member who shared this link credit for my signup").count(),0);
    await p.reload();
    await p.getByLabel("I am 18 or older").check();
    const checkbox=p.getByLabel("Give the member who shared this link credit for my signup");
    assert.equal(await checkbox.isChecked(),false,"referral is explicit opt-in even after reload");
    assert.equal((await summary(owner)).data.membersJoined,0,"clicks do not count");
    assert(urls.every(u=>!u.includes(code)),"fragment absent from HTTP requests");
    await p.getByPlaceholder("Display name",{exact:true}).fill(handle);
    await p.getByPlaceholder("Handle",{exact:true}).fill(handle);
    await p.getByPlaceholder("Email",{exact:true}).fill(handle+"@fixture.invalid");
    await p.getByPlaceholder("Password, 10+ characters with a letter and number").fill(pw);
    if(accept)await checkbox.check();
    if(process.env.INVITE_SCREENSHOT_DIR&&accept){
      await mkdir(process.env.INVITE_SCREENSHOT_DIR,{recursive:true});
      // Capture only synthetic data; no actual member or production records.
      await checkbox.scrollIntoViewIfNeeded();
      await p.screenshot({path:join(process.env.INVITE_SCREENSHOT_DIR,"invite-opt-in-synthetic.png"),fullPage:true});
    }
    await p.getByRole("button",{name:"Sign up",exact:true}).click();
    await p.getByRole("button",{name:"I saved these codes",exact:true}).click();
    await p.getByRole("heading",{name:"Home",exact:true}).waitFor();
    assert.equal(signupPayloads.length,1);
    assert.equal(signupPayloads[0].creditInvite,accept?true:undefined);
    assert.equal(signupPayloads[0].inviteCode,accept?code:undefined);
    assert.equal(new URL(p.url()).hash,"");
    const j=jar();for(const c of await context.cookies(base))j.cookies.set(c.name,c.value);
    await context.close();return j;
  }
  // Declined first, then opted-in: both use real mobile signup.
  const declined=await browserSignup("declineinvite",false);
  assert.equal((await summary(declined)).data.joinedWithInvite,false);
  const joined=await browserSignup("acceptinvite",true);
  assert.equal((await summary(joined)).data.joinedWithInvite,true);
  assert.equal((await summary(owner)).data.membersJoined,1);
  await page.getByRole("button",{name:"Refresh count",exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="Members joined"]')?.textContent==="1");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),true);
  assert(!await page.getByText("acceptinvite",{exact:true}).isVisible());
  if(process.env.INVITE_SCREENSHOT_DIR){
    await page.screenshot({path:join(process.env.INVITE_SCREENSHOT_DIR,"invite-owner-synthetic.png"),fullPage:true});
  }
  // Desktop menu also offers the same stable link and its private count.
  const desktop=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:"block"});
  await desktop.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await desktop.addCookies([{name:"nl_session",value:ownerToken,url:base}]);const desk=await desktop.newPage();
  await desk.goto(base);await desk.getByRole("button",{name:"Account menu for "+ownerName,exact:true}).filter({visible:true}).click();
  await desk.getByRole("link",{name:"Invite friends",exact:true}).filter({visible:true}).click();
  assert.equal(await desk.getByLabel("Your invite link").inputValue(),link);
  await desk.goto(localInvite);
  await desk.getByRole("heading",{name:"Home",exact:true}).waitFor();
  assert.equal(await desk.getByRole("heading",{name:"Create an account",exact:true}).count(),0);
  await desk.waitForFunction(()=>!location.hash);
  await desktop.close();
  console.log("Actual mobile/desktop account menus, stable copy, privacy-safe link navigation, adult gate and optional signup attribution passed.");
  // Malformed, forged, no consent, and existing session attempts stay ordinary signups.
  for(const [handle,payload] of [
    ["badtoken",credit(code+"\n")],["unknowninvite",credit(randomBytes(32).toString("base64url"))],
    ["noconsent",{inviteCode:code}],["notboolean",{creditInvite:"true",inviteCode:code}],
  ]){
    const j=jar(),res=await signup(j,handle,payload);assert.equal(res.status,200);
    assert.equal((await summary(j)).data.joinedWithInvite,false);
  }
  assert.equal((await signup(jar(),"underageinvite",{...credit(code),eligibility:"ineligible"})).status,403);
  assert.equal((await signup(jar(),"acceptinvite",{...credit(linkCode(otherLink))})).status,409);
  const signed=jar(ownerToken);assert.equal((await signup(signed,"signedinnew",credit(code))).status,200);
  assert.equal((await summary(signed)).data.joinedWithInvite,false);
  assert.equal((await summary(owner)).data.membersJoined,1);
  const raceA=jar(),raceB=jar();
  const race=await Promise.all([signup(raceA,"raceinvite",credit(code)),signup(raceB,"raceinvite",credit(linkCode(otherLink)))]);
  assert.equal(race.filter(r=>r.status===200).length,1);
  assert.equal((await summary(owner)).data.membersJoined+(await summary(other)).data.membersJoined,2,"one successful concurrent account, one credit");
  const winner=race[0].status===200?raceA:raceB;
  assert.equal((await summary(winner)).data.joinedWithInvite,true);
  const successOwnerCount=(await summary(owner)).data.membersJoined;
  async function suspend(handle,suspended){const r=await call(owner,"/api/admin/suspend","POST",{handle,suspended});assert.equal(r.status,200);}
  await suspend("acceptinvite",true);
  assert.equal((await summary(owner)).data.membersJoined,successOwnerCount-1);
  assert.equal((await summary(joined)).status,401);
  await suspend("acceptinvite",false);
  assert.equal((await summary(owner)).data.membersJoined,successOwnerCount);
  // An unavailable inviter must never block a valid signup or award credit.
  await suspend("otherinviter",true);
  const banned=jar();assert.equal((await signup(banned,"bannedlink",credit(linkCode(otherLink)))).status,200);
  assert.equal((await summary(banned)).data.joinedWithInvite,false);
  await suspend("otherinviter",false);
  assert.equal((await call(other,"/api/auth/login","POST",{login:"otherinviter",password:pw})).status,200);
  assert.equal((await call(joined,"/api/auth/login","POST",{login:"acceptinvite",password:pw})).status,200);
  const exp=await call(owner,"/api/export");
  assert.equal(exp.data.invitations.link,link);
  assert.equal(exp.data.invitations.membersJoined,successOwnerCount);
  assert(!JSON.stringify(exp.data.invitations).includes("acceptinvite"));
  assert.equal((await call(joined,"/api/export")).data.invitations.joinedWithInvite,true);
  assert.equal((await call(joined,"/api/account","DELETE",{confirmed:true,password:pw})).status,200);
  assert.equal((await summary(owner)).data.membersJoined,successOwnerCount-1);
  const oldOther=(await summary(other)).data.membersJoined;
  assert.equal((await call(other,"/api/account","DELETE",{confirmed:true,password:pw})).status,200);
  assert.equal((await summary(other)).status,401);
  const deadLink=jar();assert.equal((await signup(deadLink,"deletedlink",credit(linkCode(otherLink)))).status,200);
  assert.equal((await summary(deadLink)).data.joinedWithInvite,false);
  if(oldOther)assert.equal((await summary(winner)).data.joinedWithInvite,false,"deleted inviter relationship cascaded");
  assert.equal((await call(owner,"/api/account","DELETE",{confirmed:true,password:pw})).status,200);
  assert.equal((await summary(winner)).data.joinedWithInvite,false,"remaining inviter deletion cascaded");
  const gone=jar();assert.equal((await signup(gone,"removedowner",credit(code))).status,200);
  assert.equal((await summary(gone)).data.joinedWithInvite,false);
  console.log("API: authorization, CSRF, rate scope, concurrent link creation, duplicate races, malformed/unknown code, signed-in self referral, suspension, deletion, private export and count passed.");
  await browser.close();browser=null;
  app.kill();await new Promise(r=>app.once("exit",r));
  const check=new PGlite(join(dir,"db"));
  try{
    const [links]= (await check.query("select count(*)::int as n from member_invite_links")).rows;
    const [credits]=(await check.query("select count(*)::int as n from member_invite_credits")).rows;
    assert.equal(links.n,0);assert.equal(credits.n,0);
  }finally{await check.close();}
  console.log("PGlite confirmed account deletion removed all referral links and associated credits.");
}catch(error){console.error(log.slice(-12000));throw error;}
finally{if(browser)await browser.close();if(app.exitCode===null&&app.signalCode===null){app.kill();await new Promise(r=>app.once("exit",r));}await rm(dir,{recursive:true,force:true});}
