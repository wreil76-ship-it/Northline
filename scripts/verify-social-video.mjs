// Synthetic content only. All external requests are intercepted, never sent to Meta.
import assert from "node:assert/strict";
import {parseSocialVideo,firstSocialVideo} from "../src/lib/social-video.ts";
import {stripTypeScriptTypes} from "node:module";
import {pathToFileURL} from "node:url";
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
for(const url of ["http://facebook.com/reel/123","https://facebook.com.evil.invalid/reel/123","https://facebook.com@evil.invalid/reel/123","https://evil@facebook.com/reel/123","https://facebook.com:8080/reel/123","https://www.facebook.com/groups/123/videos/456","https://fb.watch/abc","https://facebook.com/share/p/abcdef","https://instagram.com/direct/inbox","https://instagram.com/reel/hello%2Fworld","https://facebook.com/watch?v=123&v=456","https://www.instagram.com/p/abc/embed/","https://example.invalid/?next="+ig])assert.equal(parseSocialVideo(url),null,url);
assert.equal(firstSocialVideo("Nested https://evil.invalid/?next="+ig),null);
assert.equal(firstSocialVideo("A post ("+ig+").").provider,"Instagram");
assert.equal(firstSocialVideo(ig+" "+fb).provider,"Instagram");
// Reproduce Facebook mobile Share links redirecting to a story.php permalink.
const short="https://www.facebook.com/share/v/SyntheticShare123/?tracking=not-forwarded";
const canonical="https://www.facebook.com/story.php?story_fbid=123456789012345&id=456789012345";
const mobileShort="https://www.facebook.com/share/v/MobileRedirect123/";
const mobileCanonical="https://www.facebook.com/story.php?story_fbid=123456789012346&id=456789012345";
const blankVideo="https://www.facebook.com/reel/987654321012345/";
assert.equal(parseSocialVideo(short).short,true);
assert.ok(parseSocialVideo("https://fb.watch/SyntheticShare123/").short);
assert.equal(parseSocialVideo(canonical+"&rdid=tracking").url,canonical);
assert.equal(new URL(parseSocialVideo(canonical).frame).searchParams.get("width"),"552");
assert.equal(new URL(parseSocialVideo(canonical).frame).searchParams.get("height"),"500");
const source=await readFile("src/lib/facebook-share.ts","utf8");
const moduleText=stripTypeScriptTypes(source,{mode:"strip"})
  .replace('"./social-video"',JSON.stringify(pathToFileURL(resolve("src/lib/social-video.ts")).href));
const {resolveFacebookShare}=await import("data:text/javascript;base64,"+Buffer.from(moduleText).toString("base64"));
const calls=[];
const fake=async(url,opts)=>{
  calls.push([url,opts]);assert.equal(opts.redirect,"manual");assert.equal(opts.credentials,"omit");
  if(opts.method==="HEAD")return new Response(null,{status:302,headers:{location:canonical+"&rdid=not-forwarded"}});
  assert.equal(new URL(url).hostname,"graph.facebook.com");assert.equal(new URL(url).pathname,"/v27.0/oembed_post");
  assert.equal(new URL(url).searchParams.get("url"),canonical);
  return Response.json({provider_name:"Facebook",html:'<iframe src="https://www.facebook.com/plugins/post.php?width=552&amp;height=500&amp;href='+encodeURIComponent(canonical)+'"></iframe>'});
};
const resolved=await resolveFacebookShare(short,fake);assert.equal(resolved.url,canonical);assert.equal(resolved.post,true);assert.equal(calls.length,2);
assert.equal(calls[0][0],"https://www.facebook.com/share/v/SyntheticShare123/");
for(const location of ["https://127.0.0.1/reel/123","https://evil.invalid/reel/123","https://www.facebook.com/login.php","https://www.facebook.com/share/v/SyntheticShare123/"]){
  let n=0;assert.equal(await resolveFacebookShare(short,async()=>{n++;return new Response(null,{status:302,headers:{location}});}),null);assert.equal(n,1);
}
assert.equal(await resolveFacebookShare(short,async(_url,opts)=>opts.method==="HEAD"
  ?new Response(null,{status:302,headers:{location:canonical}})
  :Response.json({provider_name:"Facebook",html:'<iframe src="https://evil.invalid/"></iframe>'})),null);
assert.equal(await resolveFacebookShare(short,async(_url,opts)=>opts.method==="HEAD"
  ?new Response(null,{status:302,headers:{location:canonical}})
  :Response.json({error:{message:"not public"}},{status:400})),null);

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
    ["fb",fb,false,false],["ig",ig,false,false],["short",short,false,false],["mobileRedirect",mobileShort,false,false],["blank",blankVideo,false,false],["failedShort","https://www.facebook.com/share/v/Unavailable123/",false,false],["unsupported","https://facebook.com/share/p/Unknown123/",false,false],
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
  browser=await chromium.launch({headless:true,args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await context.addCookies([{name:"nl_session",value:tokens.reader,url:base}]);
  const external=[];const resolves=[];
  await context.route("**/*",async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===base){if(url.pathname==="/api/facebook/resolve-share"){resolves.push(request.postDataJSON());return route.fulfill({json:{url:resolves.at(-1).url.includes("Unavailable123")?null:resolves.at(-1).url.includes("MobileRedirect123")?mobileCanonical:canonical}});}return route.continue();}
    external.push({url:request.url(),headers:await request.allHeaders()});
    if(url.hostname==="www.facebook.com"&&url.pathname==="/plugins/post.php"&&url.searchParams.get("href")===mobileCanonical){
      // Reproduce Meta's real mobile redirect: official /post.php -> mobile /video.php.
      const destination="https://m.facebook.com/plugins/video.php?"+new URLSearchParams({href:"https://www.facebook.com/reel/123456789012345/",show_text:"1"});
      // Playwright routing does not intercept each hop of an HTTP redirect. Use
      // an explicit in-frame navigation to the same destination instead, and
      // disable DNS for any non-local request not covered by the fixture routes.
      return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><meta http-equiv=\"refresh\" content=\"0;url="+destination.replaceAll("&","&amp;")+"\">"});
    }
    if(url.hostname==="www.facebook.com"&&url.searchParams.get("href")===blankVideo)return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><html><body></body></html>"});
    if(url.hostname==="m.facebook.com"&&url.pathname==="/plugins/video.php")return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><html><body>Mobile redirect succeeded (no remote video)</body></html>"});
    if(["www.facebook.com","www.instagram.com"].includes(url.hostname))return route.fulfill({status:200,contentType:"text/html",body:"<!doctype html><html><body>Synthetic embed fixture (no remote video)</body></html>"});
    return route.abort();
  });
  const page=await context.newPage();
  async function open(kind){return page.goto(base+"/p/"+posts[kind]);}
  for(const [kind,provider] of [["fb","Facebook"],["ig","Instagram"]]){
    const res=await open(kind),csp=res.headers()["content-security-policy"];
    assert.match(csp,/frame-src 'self' https:\/\/www\.facebook\.com\/plugins\/video\.php https:\/\/www\.facebook\.com\/plugins\/post\.php https:\/\/m\.facebook\.com\/plugins\/video\.php https:\/\/www\.instagram\.com\/p\/ https:\/\/www\.instagram\.com\/reel\//);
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
  for(const kind of ["unsupported","impostor","hidden","removed"]){
    await open(kind);await page.waitForTimeout(300);
    assert.equal(await page.locator(".social-video-card").count(),0,kind);
  }
  await open("two");await page.getByRole("button",{name:"Load Facebook video"}).waitFor();
  assert.equal(await page.locator(".social-video-card").count(),1);
  assert.equal(external.length,2,"no third-party requests for unsupported, hidden or unopened content");
  const token=(await context.cookies(base)).find(c=>c.name==="nl_csrf")?.value;assert.ok(token);
  assert.equal((await context.request.post(base+"/api/facebook/resolve-share",{headers:{origin:base,"x-csrf-token":decodeURIComponent(token)},data:{url:"https://evil.invalid/share/v/Bad123"}})).status(),400);
  assert.equal((await context.request.post(base+"/api/facebook/resolve-share",{headers:{origin:base},data:{url:short}})).status(),403);
  await open("short");const shortCard=page.getByRole("region",{name:"Facebook shared content"});await shortCard.waitFor();
  assert.equal(resolves.length,0);assert.equal(await shortCard.locator("iframe").count(),0);
  await shortCard.getByRole("button",{name:"Load Facebook video"}).tap();
  await page.frameLocator("iframe[title='Facebook embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
  assert.equal(resolves.length,1);assert.match(resolves[0].url,/\/share\/v\/SyntheticShare123\/$/);
  assert.match(await shortCard.locator("iframe").getAttribute("src"),/plugins\/post\.php/);
  await shortCard.getByRole("button",{name:"Close player"}).tap();
  await open("failedShort");await page.getByRole("button",{name:"Load Facebook video"}).tap();
  await page.getByText("Facebook did not provide a public embed for this link.",{exact:false}).waitFor();
  assert.equal(await page.locator("iframe").count(),0);
  await open("mobileRedirect");
  const redirected=page.getByRole("region",{name:"Facebook shared content"});await redirected.getByRole("button",{name:"Load Facebook video"}).tap();
  await page.frameLocator("iframe[title='Facebook embedded content']").getByText("Mobile redirect succeeded (no remote video)").waitFor();
  assert.ok(external.some(x=>new URL(x.url).hostname==="m.facebook.com"&&new URL(x.url).pathname==="/plugins/video.php"));
  const storyRect=await redirected.locator("iframe").boundingBox(),storyRetry=await redirected.getByRole("button",{name:"Retry player"}).boundingBox();
  assert.ok(storyRect.height<=440&&storyRect.height>100&&storyRetry.y<storyRect.y,"bounded story and recovery controls above player");
  await open("blank");
  const blankCard=page.getByRole("region",{name:"Facebook shared content"});await blankCard.getByRole("button",{name:"Load Facebook video"}).tap();
  await blankCard.getByText("Player blank or not playing? Retry or use Open original.").waitFor();
  const blankRect=await blankCard.locator("iframe").boundingBox(),retryRect=await blankCard.getByRole("button",{name:"Retry player"}).boundingBox();
  assert.ok(blankRect.height<=480&&retryRect.y<blankRect.y,"blank cross-origin frame stays bounded, fallback visible above");
  const blankCount=external.filter(x=>new URL(x.url).searchParams.get("href")===blankVideo).length;
  await blankCard.getByRole("button",{name:"Retry player"}).tap();
  await blankCard.getByText("Player blank or not playing? Retry or use Open original.").waitFor();
  assert.equal(external.filter(x=>new URL(x.url).searchParams.get("href")===blankVideo).length,blankCount+1);
  assert.ok(await blankCard.getByRole("link",{name:"Open original",exact:false}).isVisible());
  await blankCard.getByRole("button",{name:"Close player"}).tap();assert.equal(await blankCard.locator("iframe").count(),0);
  // Opt-in once, automatically load visible supported content on subsequent pages.
  await open("fb");await page.getByRole("button",{name:"Always show external videos"}).waitFor();
  await page.getByRole("button",{name:"Always show external videos"}).tap();
  const auto=page.locator("iframe[title='Facebook embedded content']");await auto.waitFor();
  await page.frameLocator("iframe[title='Facebook embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
  assert.match(await auto.getAttribute("src"),/autoplay=true/);
  await page.getByRole("button",{name:"Close player"}).tap();assert.equal(await auto.count(),0);
  await open("short");await page.frameLocator("iframe[title='Facebook embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
  await open("ig");await page.frameLocator("iframe[title='Instagram embedded content']").getByText("Synthetic embed fixture (no remote video)").waitFor();
  await page.goto(base+"/settings");
  const pref=page.getByRole("checkbox",{name:"Always show external videos"});await pref.waitFor();assert.equal(await pref.isChecked(),true);await pref.uncheck();
  const count=external.length;await open("fb");await page.getByRole("button",{name:"Load Facebook video"}).waitFor();assert.equal(await page.locator("iframe").count(),0);assert.equal(external.length,count);
  const guest=await browser.newContext();await guest.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const guestPage=await guest.newPage();await guestPage.goto(base+"/p/"+posts.fb);await guestPage.waitForTimeout(300);assert.equal(await guestPage.locator(".social-video-card").count(),0);
  await guest.close();await context.close();
  console.log("PASS: Facebook share and Safari mobile player redirects, bounded blank-player recovery, official story embed, strict provider parsing, tracking stripped, no requests before consent, both synthetic inline frames, no Giv’er cookies/referrer, close and fallback links, private/hidden/removed safety, mobile layout.");
}catch(e){console.error(log.slice(-6000));throw e;}
finally{if(browser)await browser.close();app.kill("SIGTERM");await new Promise(done=>{if(app.exitCode!==null)done();else app.once("exit",done);});await rm(dir,{recursive:true,force:true});}
