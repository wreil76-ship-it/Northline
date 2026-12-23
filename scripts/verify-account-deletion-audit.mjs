import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import sharp from "sharp";
const temp=await mkdtemp(join(tmpdir(),"giver-account-delete-"));
const portProbe=createServer();await new Promise(resolve=>portProbe.listen(0,"127.0.0.1",resolve));
const port=portProbe.address().port;await new Promise(resolve=>portProbe.close(resolve));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:temp,GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",GIVER_MEDIA_REVIEW_ENABLED:"0",ADMIN_HANDLES:"unclaimedqaowner"};
for(const key of ["DATABASE_URL","CURSOR_APP_ID","FLY_APP_NAME","TRUST_PROXY","GIPHY_WEB_KEY","GIPHY_IOS_PICKER_KEY","GIPHY_IOS_FEED_KEY","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY"])delete env[key];
const child=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:["ignore","ignore","inherit"]});
const pw=randomBytes(12).toString("base64url")+"A1";
const deleted="syntheticreviewlogin",peer="syntheticreviewpeer";
const token="synthetic-deletion-"+randomBytes(6).toString("hex");
const jar=()=>new Map();
async function call(j,path,method="GET",body,extra={}){
  const headers=new Headers({origin:base,"sec-fetch-site":"same-origin",cookie:[...j].map(([k,v])=>k+"="+v).join("; "),...extra});
  if(method!=="GET"&&method!=="HEAD"&&!headers.has("x-csrf-token"))headers.set("x-csrf-token",decodeURIComponent(j.get("nl_csrf")??""));
  if(typeof body==="string")headers.set("content-type","application/json");
  const r=await fetch(base+path,{method,body,headers});
  for(const cookie of r.headers.getSetCookie()){const pair=cookie.split(";")[0],eq=pair.indexOf("=");j.set(pair.slice(0,eq),pair.slice(eq+1));}
  return r;
}
async function json(j,path,method="GET",body,expected=200){
  const r=await call(j,path,method,body===undefined?undefined:JSON.stringify(body));
  const raw=await r.text();assert.equal(r.status,expected,path+" "+raw);return JSON.parse(raw);
}
async function signup(handle){
  const j=jar(), result=await json(j,"/api/auth/signup","POST",{handle,displayName:"Synthetic deletion QA",email:handle+"@example.test",password:pw});
  return {j,id:result.user.id};
}
async function stop(){if(child.exitCode===null&&child.signalCode===null){child.kill();await new Promise(resolve=>child.once("exit",resolve));}}
let browser;
try{
  for(let i=0;i<100;i++){try{if((await fetch(base+"/api/health")).ok)break;}catch{}assert.ok(i<99);await delay(250);}
  const subject=await signup(deleted), other=await signup(peer), stale=jar();
  await json(stale,"/api/auth/login","POST",{login:deleted,password:pw});
  const view=await json(subject.j,"/api/me");assert.equal(view.user.isAdmin,false);
  await json(subject.j,"/api/me","PATCH",{dmPolicy:"everyone"});
  await json(other.j,"/api/me","PATCH",{dmPolicy:"everyone"});
  const png=await sharp({create:{width:32,height:32,channels:3,background:"blue"}}).png().toBuffer();
  const form=new FormData();form.set("file",new Blob([png],{type:"image/png"}),"synthetic.png");
  const uploaded=await call(subject.j,"/api/media","POST",form);assert.equal(uploaded.status,201);
  const mediaId=(await uploaded.json()).id;
  const own=(await json(subject.j,"/api/posts","POST",{body:token,mediaId},201)).post.id;
  const reply=(await json(other.j,"/api/posts","POST",{body:"Synthetic peer reply",replyToId:own},201)).post.id;
  const quote=(await json(other.j,"/api/posts","POST",{body:"Synthetic peer quote",quoteOfId:own},201)).post.id;
  const outgoing=(await json(subject.j,"/api/messages/"+peer,"POST",{body:token+" message evidence"},201)).message.id;
  await json(other.j,"/api/messages/"+deleted,"POST",{body:"Synthetic unreported peer DM"},201);
  await json(other.j,"/api/reports","POST",{targetType:"message",messageId:outgoing,category:"harassment",details:"Synthetic evidence retention test"},201);
  const originalExport=await json(subject.j,"/api/export");
  assert.ok(JSON.stringify(originalExport).includes(token));
  assert.equal((await call(other.j,"/api/media/"+mediaId)).status,200);
  await json(subject.j,"/api/account","DELETE",{confirm:"wrong-handle"},400);
  assert.equal((await call(subject.j,"/api/account","DELETE",JSON.stringify({confirm:deleted}),{"x-csrf-token":"wrong"})).status,403);
  const require=createRequire(join(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"));
  const {chromium}=require("playwright");
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await context.addCookies([...subject.j].filter(([key])=>key==="nl_session"||key==="nl_csrf").map(([name,value])=>({name,value:decodeURIComponent(value),url:base})));
  const page=await context.newPage();
  await page.goto(base+"/settings");
  await page.getByRole("heading",{name:"Privacy & Security Center"}).waitFor();
  await page.getByText("Other members’ reports may retain selected evidence", {exact:false}).waitFor();
  const confirm=page.getByPlaceholder("Type "+deleted+" to confirm");
  await confirm.fill(deleted);
  const response=page.waitForResponse(r=>r.url()===base+"/api/account"&&r.request().method()==="DELETE");
  await page.getByRole("button",{name:"Delete my account"}).click();
  assert.equal((await response).status(),200);
  await page.waitForURL(base+"/");
  await context.close();
  assert.equal((await json(subject.j,"/api/me")).user,null);
  assert.equal((await json(stale,"/api/me")).user,null);
  assert.equal((await call(other.j,"/api/users/"+deleted)).status,404);
  assert.equal((await call(other.j,"/api/posts/"+own)).status,404);
  assert.equal((await call(other.j,"/api/posts/"+reply)).status,404,"Existing DB cascade removes peer replies to deleted parents");
  const quoted=(await json(other.j,"/api/posts/"+quote)).post;
  assert.equal(quoted.quote,null,"Peer quote text remains but reference is removed");
  assert.equal((await call(other.j,"/api/messages/"+deleted)).status,404);
  assert.equal((await call(other.j,"/api/media/"+mediaId)).status,404);
  const peerExport=await json(other.j,"/api/export");
  assert.ok(!JSON.stringify(peerExport).includes(token));
  await stop();
  // DB audit after shutdown prevents PGlite concurrent-open issues. This is a disposable local test directory only.
  const db=new PGlite(join(temp,"db"));
  try{
    const count=async(query,params)=>Number((await db.query(query,params)).rows[0].n);
    assert.equal(await count("select count(*) n from users where id=$1",[subject.id]),0);
    assert.equal(await count("select count(*) n from posts where author_id=$1",[subject.id]),0);
    assert.equal(await count("select count(*) n from direct_messages where sender_id=$1 or recipient_id=$1",[subject.id]),0);
    assert.equal(await count("select count(*) n from sessions where user_id=$1",[subject.id]),0);
    assert.equal(await count("select count(*) n from media where owner_id=$1",[subject.id]),0);
    assert.equal(await count("select count(*) n from reports where message_id is null and target_user_id is null and message_evidence=$1",[token+" message evidence"]),1,"Report evidence is retained after target deletion");
    assert.equal(await count("select count(*) n from posts where id=$1",[quote]),1);
  }finally{await db.close();}
  await assert.rejects(access(join(temp,"uploads",mediaId+".webp")));
  console.log("Verified ordinary reviewer-style synthetic account deletion from actual mobile website UI, native wire API authorization, session revocation, post/DM/media DB and disk removal. Existing peer replies cascade; peer quote remains; third-party report evidence persists and must be disclosed/retention reviewed.");
}finally{if(browser)await browser.close();await stop();await rm(temp,{recursive:true,force:true});}
