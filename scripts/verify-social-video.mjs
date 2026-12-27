// Synthetic content only. All external requests are intercepted, never sent to Meta.
import assert from "node:assert/strict";
import {parseSocialVideo,firstSocialVideo} from "../src/lib/social-video.ts";
import {PGlite} from "@electric-sql/pglite";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {mkdtemp,readdir,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {createRequire} from "node:module";

const fb="https://www.facebook.com/synthetic/videos/123456789012345/?tracking=synthetic-only";
const ig="https://www.instagram.com/reel/Synthetic123/?igsh=synthetic-only";
for(const url of [fb,"https://www.facebook.com/reel/123456789012345","https://m.facebook.com/watch/?v=123456789012345",ig,"https://instagram.com/p/Synthetic123"]){
  const v=parseSocialVideo(url);assert.ok(v,url);assert.ok(!v.frame.includes("synthetic-only"));
  assert.equal(new URL(v.frame).hostname,v.provider==="Facebook"?"www.facebook.com":"www.instagram.com");
}
for(const url of ["http://facebook.com/reel/123","https://facebook.com.evil.invalid/reel/123","https://facebook.com@evil.invalid/reel/123","https://evil@facebook.com/reel/123","https://facebook.com:8080/reel/123","https://www.facebook.com/groups/123/videos/456","https://fb.watch/abcdef","https://facebook.com/share/v/abcdef","https://instagram.com/direct/inbox","https://instagram.com/reel/hello%2Fworld","https://facebook.com/watch?v=123&v=456","https://www.instagram.com/p/abc/embed/","https://example.invalid/?next="+ig])assert.equal(parseSocialVideo(url),null,url);
assert.equal(firstSocialVideo("Nested https://evil.invalid/?next="+ig),null);
assert.equal(firstSocialVideo("A post ("+ig+").").provider,"Instagram");
assert.equal(firstSocialVideo(ig+" "+fb).provider,"Instagram");

const dir=await mkdtemp(join(tmpdir(),"giver-embed-test-"));
const db=new PGlite(join(dir,"db"));const users={},tokens={},posts={};
try{
  await db.exec("create table schema_migrations(name text primary key)");
  for(const file of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",file),"utf8"));
    await db.query("insert into schema_migrations values($1)",[file]);
  }
  for(const h of ["author","reader"]){
    users[h]=randomUUID();tokens[h]=randomBytes(32).toString("base64url");
    await db.query("insert into users(id,handle,display_name,email,password_hash,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-only',now()-interval '2 days','adult',now())",[users[h],h,h+"@fixture.invalid"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[users[h],createHash("sha256").update(tokens[h]).digest("hex")]);
  }
  for(const [kind,body,hidden,removed] of [
    ["fb",fb,false,false],["ig",ig,false,false],["short","https://fb.watch/synthetic",false,false],
    ["impostor","https://facebook.com.evil.invalid/reel/123456789012345",false,false],
    ["hidden",fb,true,false],["removed",ig,false,true],["two",fb+" "+ig,false,false]
  ])posts[kind]=(await db.query("insert into posts(author_id,body,hidden,removed) values($1,$2,$3,$4) returning id",[users.author,body,hidden,removed])).rows[0].id;
}finally{await db.close();}
const socket=createServer();await new Promise(done=>socket.listen(0,"127.0.0.1",done));
const port=socket.address().port;await new Promise(done=>socket.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","GIVER_APNS_PRIVATE_KEY","RESEND_API_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="",browser;app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
try{
  let healthy=false;for(let n=0;n<150;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await new Promise(r=>setTimeout(r,200));}assert.ok(healthy);
  const driver=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));const {chromium}=driver("playwright");
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await context.addCookies([{name:"nl_session",value:tokens.reader,url:base}]);
  const external=[];
  await context.route("**/*",async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===base)return route.continue();
    external.push({url:request.url(),headers:await request.allHeaders()});
    if(["www.facebook.com","www.instagram.com"].includes(url.hostname))return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><html><body>Synthetic embed fixture (no remote video)</body></html>"});
    return route.abort();
  });
  const page=await context.newPage();
  async function open(kind){return page.goto(base+"/p/"+posts[kind]);}
  for(const [kind,provider] of [["fb","Facebook"],["ig","Instagram"]]){
    const res=await open(kind),csp=res.headers()["content-security-policy"];
    assert.match(csp,/frame-src 'self' https:\/\/www\.facebook\.com\/plugins\/video\.php https:\/\/www\.instagram\.com\/p\/ https:\/\/www\.instagram\.com\/reel\//);
    assert.ok(!/script-src[^;]*facebook|script-src[^;]*instagram|connect-src[^;]*facebook|connect-src[^;]*instagram/.test(csp));
    const card=page.getByRole("region",{name:provider+" shared content"});await card.waitFor();
    const btn=card.getByRole("button",{name:"Load "+provider+" "+(provider==="Facebook"?"video":"post")});await btn.waitFor();
    assert.equal(await card.locator("iframe").count(),0);assert.equal(external.length,kind==="fb"?0:1);
    const before=external.length;await btn.tap();
    const iframe=card.locator("iframe");await iframe.waitFor();
    await card.getByRole("button",{name:"Close player"}).waitFor();
    await page.frameLocator("iframe[title='"+provider+" embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
    assert.equal(external.length,before+1);
    assert.equal(iframe&&await iframe.getAttribute("referrerpolicy"),"no-referrer");
    const sandbox=await iframe.getAttribute("sandbox");assert.ok(!sandbox.includes("allow-top-navigation")&&!sandbox.includes("allow-popups"));
    assert.ok(!external[before].url.includes("synthetic-only"));
    assert.ok(!external[before].headers.referer);
    assert.ok(!external[before].headers.cookie?.includes("nl_session"));
    const rect=await iframe.boundingBox();assert.ok(rect.width<=390&&rect.width>100);
    assert.ok(await card.getByRole("link",{name:"Open original",exact:false}).isVisible());
    await card.getByRole("button",{name:"Close player"}).tap();assert.equal(await card.locator("iframe").count(),0);
  }
  for(const kind of ["short","impostor","hidden","removed"]){
    await open(kind);await page.waitForTimeout(300);
    assert.equal(await page.locator(".social-video-card").count(),0,kind);
  }
  await open("two");await page.getByRole("button",{name:"Load Facebook video"}).waitFor();
  assert.equal(await page.locator(".social-video-card").count(),1);
  assert.equal(external.length,2,"no third-party requests for unsupported, hidden or unopened content");
  // Opt-in once, automatically load visible supported content on subsequent pages.
  await open("fb");await page.getByRole("button",{name:"Always show external videos"}).waitFor();
  await page.getByRole("button",{name:"Always show external videos"}).tap();
  const auto=page.locator("iframe[title='Facebook embedded content']");await auto.waitFor();
  await page.frameLocator("iframe[title='Facebook embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
  assert.match(await auto.getAttribute("src"),/autoplay=true/);
  await page.getByRole("button",{name:"Close player"}).tap();assert.equal(await auto.count(),0);
  await open("ig");await page.frameLocator("iframe[title='Instagram embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
  await page.goto(base+"/settings");
  const pref=page.getByRole("checkbox",{name:"Always show external videos"});await pref.waitFor();assert.equal(await pref.isChecked(),true);await pref.uncheck();
  const count=external.length;await open("fb");await page.getByRole("button",{name:"Load Facebook video"}).waitFor();assert.equal(await page.locator("iframe").count(),0);assert.equal(external.length,count);
  const guest=await browser.newContext();await guest.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const guestPage=await guest.newPage();await guestPage.goto(base+"/p/"+posts.fb);await guestPage.waitForTimeout(300);assert.equal(await guestPage.locator(".social-video-card").count(),0);
  await guest.close();await context.close();
  console.log("PASS: strict provider parsing, tracking stripped, no requests before consent, both synthetic inline frames, no Giv’er cookies/referrer, close and fallback links, private/hidden/removed safety, mobile layout.");
}catch(e){console.error(log.slice(-6000));throw e;}
finally{if(browser)await browser.close();app.kill("SIGTERM");await new Promise(done=>{if(app.exitCode!==null)done();else app.once("exit",done);});await rm(dir,{recursive:true,force:true});}
