// Local synthetic database and browser only; no production accounts.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"))("playwright");
const dir=await mkdtemp(join(tmpdir(),"giver-notification-actor-"));
const db=new PGlite(join(dir,"db")), ids={};
const post=randomUUID(), token=randomBytes(32).toString("base64url");
try{
  await db.exec("create table schema_migrations (name text primary key)");
  for(const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[name]);
  }
  for(const handle of ["viewer","publicactor","privateactor","approvedactor","blockedactor","mutedactor","suspendedactor","deletedactor"]){
    ids[handle]=randomUUID();
    await db.query(`insert into users(id,handle,display_name,email,password_hash,visibility,suspended,created_at,notifications_seen_at)
      values($1,$2,$3,$4,'fixture-only',$5,$6,now()-interval '48 hours',now()-interval '24 hours')`,
      [ids[handle],handle,handle.toUpperCase(),handle+"@fixture.invalid",
      ["privateactor","approvedactor"].includes(handle)?"approved":"public",handle==="suspendedactor"]);
  }
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[ids.viewer,createHash("sha256").update(token).digest("hex")]);
  await db.query("insert into posts(id,author_id,body) values($1,$2,'Synthetic notification target')",[post,ids.viewer]);
  for(const handle of Object.keys(ids).filter(h=>h!=="viewer")){
    await db.query("insert into likes(user_id,post_id,reaction) values($1,$2,'like')",[ids[handle],post]);
  }
  await db.query("insert into boosts(user_id,post_id) values($1,$2)",[ids.publicactor,post]);
  await db.query("insert into likes(user_id,post_id,reaction) values($1,$2,'like')",[ids.viewer,post]);
  await db.query("insert into follows(follower_id,followee_id,status) values($1,$2,'accepted'),($1,$3,'pending')",[ids.viewer,ids.approvedactor,ids.privateactor]);
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[ids.blockedactor,ids.viewer]);
  await db.query("insert into mutes(muter_id,muted_id) values($1,$2)",[ids.viewer,ids.mutedactor]);
  await db.query("delete from users where id=$1",[ids.deletedactor]);
}finally{await db.close();}
const sock=createServer();await new Promise(done=>sock.listen(0,"127.0.0.1",done));const port=sock.address().port;await new Promise(done=>sock.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="";app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const delay=ms=>new Promise(done=>setTimeout(done,ms));
let browser;
try{
  let healthy=false;for(let n=0;n<100;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await delay(200);}assert.ok(healthy);
  const response=await fetch(base+"/api/notifications",{headers:{cookie:"nl_session="+token}});
  assert.equal(response.status,200);assert.match(response.headers.get("cache-control"),/no-store/);
  const {items}=await response.json();
  assert.equal(items.length,4);
  for(const handle of ["publicactor","approvedactor"]){
    const item=items.find(n=>n.handle===handle);
    assert.equal(item.actorProfile.id,ids[handle]);
    assert.equal(item.actorProfile.handle,handle);
    assert.equal(item.postId,post);
    assert.equal(item.actorProfile.followStatus,handle==="publicactor"?null:"accepted");
  }
  const anon=items.find(n=>!n.handle);
  assert.equal(anon.displayName,"A member");
  assert.equal(anon.actorProfile,null);assert.equal(anon.avatarUrl,null);
  const serialized=JSON.stringify(items);
  for(const handle of ["privateactor","blockedactor","mutedactor","suspendedactor","deletedactor"]){
    assert.ok(!serialized.includes(handle));assert.ok(!serialized.includes(ids[handle]));
  }
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await context.addCookies([{name:"nl_session",value:token,url:base}]);
  await context.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const page=await context.newPage();
  await page.goto(base+"/notifications");
  const list=page.locator(".notifications-list");
  await list.waitFor({timeout:30000});
  assert.equal(await list.locator("li").count(),4);
  assert.equal(await list.locator("a a, a button, button a").count(),0);
  const profile=list.getByRole("link",{name:"Open profile for @publicactor",exact:true}).first();
  assert.equal(await profile.getAttribute("href"),"/u/publicactor");
  assert.ok((await profile.boundingBox()).height>=44);
  assert.equal(await list.getByRole("link",{name:"Open profile for @approvedactor",exact:true}).count(),1);
  const anonymous=list.locator("li").filter({hasText:"A member"});
  assert.equal(await anonymous.locator("a[href^='/u/']").count(),0);
  assert.equal(await list.locator("a[href^='/u/']").count(),3);
  const action=list.locator("li").filter({hasText:"PUBLICACTOR"}).getByRole("link",{name:"Open conversation: liked your post",exact:true});
  assert.ok((await action.boundingBox()).height>=44);
  assert.equal(await action.getAttribute("href"),"/p/"+post);
  assert.equal(await anonymous.getByRole("button",{name:/Follow/}).count(),0);
  assert.equal(await list.getByLabel("Following @approvedactor").count(),1);
  assert.equal(await list.getByRole("button",{name:"Follow @publicactor",exact:true}).count(),2);
  await list.getByRole("button",{name:"Follow @publicactor",exact:true}).first().tap();
  await page.waitForFunction(()=>document.querySelectorAll('[aria-label="Following @publicactor"]').length===2);
  assert.equal(new URL(page.url()).pathname,"/notifications");
  assert.equal(await list.getByRole("button",{name:"Follow @publicactor",exact:true}).count(),0);
  const persisted=await page.evaluate(async()=>{const r=await fetch("/api/notifications");return r.json()});
  assert.equal(persisted.items.filter(n=>n.handle==="publicactor"&&n.actorProfile?.followStatus==="accepted").length,2);
  await profile.tap();await page.waitForURL("**/u/publicactor");
  await page.goBack();await list.waitFor();
  await list.locator("li").filter({hasText:"PUBLICACTOR"}).getByRole("link",{name:"Open conversation: liked your post",exact:true}).tap();
  await page.waitForURL("**/p/"+post);
  await page.getByText("Synthetic notification target",{exact:true}).first().waitFor({timeout:30000});
  // Reproduce a short, narrow in-app browser with enlarged text and unread badge.
  await page.setViewportSize({width:320,height:420});
  await page.goto(base+"/notifications");await list.waitFor({timeout:30000});
  await page.addStyleTag({content:"html { font-size: 24px !important; }"});
  await page.waitForFunction(()=>{const nav=document.querySelector(".mobile-nav"),shell=document.querySelector(".shell");return nav&&shell&&parseFloat(getComputedStyle(shell).paddingBottom)>=nav.getBoundingClientRect().height+20});
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await page.waitForFunction(()=>{const last=document.querySelector(".notifications-list li:last-child"),nav=document.querySelector(".mobile-nav");return last&&nav&&last.getBoundingClientRect().bottom<=nav.getBoundingClientRect().top-8});
  const lastAction=list.locator("li").last().locator(".notification-description");
  assert.equal(await lastAction.getAttribute("href"),"/p/"+post);
  await lastAction.tap();await page.waitForURL("**/p/"+post);
  await context.close();
  console.log("Mobile alerts: separate actor and conversation touch targets, authorized private/public profile, redacted private nonapproved, blocked/muted/suspended/deleted suppressed, last alert above tall mobile footer at 320x420.");
}finally{
  if(browser)await browser.close();
  app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),delay(2000)]);
  if(app.exitCode===null)app.kill("SIGKILL");
  await rm(dir,{recursive:true,force:true});
}
