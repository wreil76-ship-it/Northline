// Isolated synthetic DB and actual local Next/Chromium entry points, no production accounts or provider traffic.
import assert from "node:assert/strict";
import { hashPassword } from "../src/lib/crypto.ts";
const fixturePassword = randomBytes(12).toString("base64url")+"A1";
const fixtureHash = await hashPassword(fixturePassword);
import sharp from "sharp";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash } from "node:crypto";
import { mkdtemp,readdir,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import {createRequire} from "node:module";
const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"))("playwright");

const dir=await mkdtemp(join(tmpdir(),"giver-community-gif-fixture-"));
const db=new PGlite(join(dir,"db")),users={};
try {
 await db.exec("create table schema_migrations (name text primary key)");
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations(name) values($1)",[f]);}
 for(const label of ["owner","moderator","reviewer","author","viewer","blocker","private","keyword","bodymute","contributor","ordinary","reporter","reportertwo","quota","draftuser","draftother","globalracerone","globalracertwo"]){
   const handle="gif"+label,id=randomUUID(),token=randomBytes(32).toString("base64url");
   users[label]={id,handle,token,cookies:new Map([["nl_session",token]])};
   await db.query("insert into users(id,handle,display_name,email,password_hash,province,visibility,role,age_band,age_declared_at,created_at) values($1,$2,$3,$4,$7,'Ontario, Canada',$5,$6,'adult',now(),now()-interval '48 hours')",[id,handle,"Synthetic "+label,handle+"@fixture.invalid",label==="private"?"approved":"public",["owner","moderator","reviewer"].includes(label)?"moderator":"user",fixtureHash]);
   await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
} finally {await db.close();}
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const base="http://127.0.0.1:"+port,env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:users.owner.handle,GIVER_ADULT_ELIGIBILITY:"1",GIVER_COMMUNITY_GIFS_ENABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const k of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[k];
let app,browser,log="";
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function start(){
  app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
  app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
  let ready=false;for(let n=0;n<100;n++){try{ready=(await fetch(base+"/api/health")).ok;if(ready)break;}catch{}await delay(200);}assert.ok(ready);
}
async function stop(){if(app?.exitCode===null){app.kill("SIGTERM");await new Promise(r=>app.once("exit",r));}}
async function call(who,path,method="GET",payload,expected=200){
  const jar=who.cookies;const headers={cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin","x-csrf-token":decodeURIComponent(jar.get("nl_csrf")??""),"content-type":"application/json"};
  const r=await fetch(base+path,{method,headers,...(payload===undefined?{}:{body:JSON.stringify(payload)})});
  for(const c of r.headers.getSetCookie()){const part=c.split(";")[0],i=part.indexOf("=");jar.set(part.slice(0,i),part.slice(i+1));}
  const data=await r.json();assert.equal(r.status,expected,method+" "+path.split("?")[0]+" "+JSON.stringify(data).slice(0,200));
  assert.match(r.headers.get("cache-control")??"",/no-store/);return data;
}
function gif(delay=10){
 const p=[Buffer.from("GIF89a"),Buffer.from([1,0,1,0,0x80,0,0,0,0,0,255,255,255])];
 for(let i=0;i<2;i++)p.push(Buffer.from([0x21,0xf9,4,0,delay,0,0,0,0x2c,0,0,0,0,1,0,1,0,0,2,2,i?0x4c:0x44,1,0]));p.push(Buffer.from([0x3b]));return Buffer.concat(p);
}
const endpoint="/api/community-gifs";
async function upload(user,{listed=true,credit=true,rights=true,delay=10,title="Happy dance",expect=201}={}){
 const f=new FormData();f.set("file",new Blob([gif(delay)],{type:"image/gif"}),"synthetic.gif");f.set("contribute",String(listed));f.set("credit",String(credit));f.set("rights",String(rights));f.set("title",title);f.set("tags",'["happy","dance"]');
 const jar=user.cookies;const r=await fetch(base+endpoint,{method:"POST",body:f,headers:{cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin","x-csrf-token":decodeURIComponent(jar.get("nl_csrf")??"")}});
 const result=await r.json();if(expect!==null)assert.equal(r.status,expect,JSON.stringify(result));return {...result,status:r.status};
}
async function bytes(user,id,suffix="",status=200,method="GET",legacy=false){
 const headers=user?{cookie:[...user.cookies].map(([k,v])=>k+"="+v).join("; ")}:{};
 const r=await fetch(base+(legacy?"/api/media":endpoint)+"/"+id+suffix,{headers,method});
 assert.equal(r.status,status,"byte authorization");
 assert.match(r.headers.get("cache-control")??"",/no-store/);
 if(status===200){assert.equal(r.headers.get("content-type"),"image/webp");if(method==="GET"){const body=Buffer.from(await r.arrayBuffer());assert.ok(body.length>0&&body.length<=262144);if(r.headers.has("content-length"))assert.equal(Number(r.headers.get("content-length")),body.length);assert.equal(body.subarray(0,4).toString(),"RIFF");return body;}else assert.equal((await r.arrayBuffer()).byteLength,0);}
}
const search=(user,q="",uploader=null)=>call(user,endpoint,"POST",{q,uploader});
const review=(user,id,action="approve",expected=200)=>call(user,"/api/moderation/community-gifs","POST",{id,action,confirm:true,note:action==="reject"?"Synthetic moderation reason":""},expected);

try{
 await start();for(const user of Object.values(users))await call(user,"/api/me");
 const {owner,moderator,reviewer,author,viewer,blocker,private:priv,keyword,bodymute,contributor,ordinary,reporter,reportertwo,quota}=users;
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});

 // Regression for an actual member report: a private upload is not yet a
 // contribution. It must stay private and display an actionable, honest state.
 const draftUser=users.draftuser,draftOther=users.draftother;
 const draft=(await upload(draftUser,{listed:false,credit:false,delay:26})).id;
 const draftMeta=await call(draftUser,endpoint);
 assert.equal(draftMeta.items[0].id,draft);assert.equal(draftMeta.items[0].reviewQueued,false);assert.equal(draftMeta.items[0].listed,false);
 assert.ok(!(await call(moderator,"/api/moderation/community-gifs")).items.some(x=>x.id===draft));
 await bytes(draftOther,draft,"",404);
 const proposal={contribute:true,rights:true,credit:false,title:"Synthetic draft",tags:["test"]};
 await call(draftOther,endpoint+"/"+draft,"POST",proposal,404);
 await call(draftUser,endpoint+"/"+draft,"POST",{...proposal,rights:false},400);
 const draftCtx=await browser.newContext({viewport:{width:390,height:780},serviceWorkers:"block"});
 let draftReads=0;await draftCtx.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base)return r.abort();if(u.pathname===endpoint+"/"+draft&&r.request().method()==="GET")draftReads++;return r.continue();});
 await draftCtx.addCookies([{name:"nl_session",value:draftUser.token,url:base}]);
 const draftPage=await draftCtx.newPage();await draftPage.goto(base+"/community-gifs");
 await draftPage.getByRole("button",{name:"My GIFs",exact:true}).click();
 await draftPage.getByText("GIF upload · Private draft",{exact:true}).waitFor();
 await draftPage.getByText("Only you can see this draft. It has not been sent for review.",{exact:true}).waitFor();
 await delay(150);assert.equal(draftReads,0,"private draft does not auto-load");
 await draftPage.getByRole("button",{name:"Preview GIF",exact:true}).click();await draftPage.waitForFunction(id=>{const img=document.querySelector('img[src="/api/community-gifs/'+id+'"]');return img?.complete&&img.naturalWidth>0;},draft);assert.equal(draftReads,1,"private owner reveal remains deliberate");
 await draftPage.getByText("Saved privately. Submit to the community library or attach to a post to request review.",{exact:true}).waitFor();
 await draftPage.getByRole("button",{name:"Submit to community library",exact:true}).click();
 const submitButton=draftPage.getByRole("button",{name:"Submit for review",exact:true});assert.equal(await submitButton.isEnabled(),false);
 await draftPage.getByLabel("Title for community GIF",{exact:true}).fill("Synthetic draft");
 assert.equal(await submitButton.isEnabled(),false);
 await draftPage.getByLabel("I have permission to contribute this GIF",{exact:false}).check();
 await submitButton.click();
 await draftPage.getByText("Submitted for review. Not searchable until approved.",{exact:true}).waitFor();
 await draftPage.getByText("Synthetic draft · Awaiting review",{exact:true}).waitFor();
 const submitted=(await call(draftUser,endpoint)).items;
 assert.equal(submitted.length,1);assert.equal(submitted[0].id,draft);assert.equal(submitted[0].listed,true);assert.equal(submitted[0].reviewQueued,true);assert.equal(submitted[0].credit,false);
 assert.ok((await call(moderator,"/api/moderation/community-gifs")).items.some(x=>x.id===draft));
 assert.deepEqual((await search(draftOther,"Synthetic draft")).items,[]);await bytes(draftOther,draft,"",404);
 await review(moderator,draft);
 assert.equal((await search(draftOther,"Synthetic draft")).items[0].id,draft);
 assert.equal((await search(draftOther,"Synthetic draft")).items[0].uploadedBy,null);
 await call(draftUser,endpoint+"/"+draft,"DELETE");
 await draftCtx.close();
 const ctx=await browser.newContext({viewport:{width:390,height:780},serviceWorkers:"block",reducedMotion:"no-preference"});
 let external=0,plays=0,reducedPickerQueries=[];
 await ctx.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base){external++;return r.abort();}if(/^\/api\/community-gifs\/[0-9a-f-]+$/.test(u.pathname)&&r.request().method()==="GET"){plays++;if(u.searchParams.get("browse")==="1")reducedPickerQueries.push(u.search);}return r.continue();});
 await ctx.addCookies([{name:"nl_session",value:author.token,url:base}]);
 const page=await ctx.newPage();await page.goto(base);await page.getByRole("textbox",{name:"Write a post",exact:true}).click();await page.getByRole("button",{name:"Add GIF",exact:true}).first().click();
 const dialog=page.getByRole("dialog",{name:"GIF picker"});await dialog.getByRole("heading",{name:"Giv’er community GIFs"}).waitFor();
 assert.equal(external,0);assert.equal(plays,0);assert.equal(await dialog.getByAltText("Powered by GIPHY").count(),0);
 await dialog.getByRole("button",{name:"GIPHY",exact:true}).click();await dialog.getByAltText("Powered by GIPHY").waitFor();await dialog.getByRole("button",{name:"Back to Giv’er community GIFs"}).click();await dialog.getByRole("heading",{name:"Giv’er community GIFs"}).waitFor();
 await dialog.getByText("Upload your own GIF",{exact:true}).click();
 const animationFixture=await sharp(Buffer.concat([Buffer.alloc(48*48*3,0),Buffer.alloc(48*48*3,255)]),{raw:{width:48,height:96,channels:3,pageHeight:48}}).gif({loop:0,delay:[400,400]}).toBuffer();
 await dialog.getByLabel("Choose GIF").setInputFiles({name:"synthetic.gif",mimeType:"image/gif",buffer:animationFixture});
 await dialog.getByLabel("I made this GIF",{exact:false}).check();await dialog.getByLabel("Contribute to the searchable Giv’er",{exact:false}).check();
 await dialog.getByLabel("Title",{exact:true}).fill("Happy dance");await dialog.getByLabel("Tags (up to five words",{exact:false}).fill("happy,dance");
 await dialog.getByLabel("Show “Uploaded by”",{exact:false}).check();
 await dialog.getByRole("button",{name:"Upload and attach"}).click();await page.getByText("Awaiting review. Other members cannot see this GIF yet.").waitFor();
 assert.equal(plays,0,"draft does not automatically load animation");
 await page.getByRole("button",{name:"Full Send",exact:true}).first().click();
 await page.waitForFunction(()=>document.querySelectorAll("article.post").length>0);
 await page.locator("article.post").getByRole("button",{name:"Play GIF: Happy dance",exact:true}).first().waitFor();await delay(200);assert.equal(plays,0,"pending post never autoplays for its owner even with normal motion");
 await page.emulateMedia({reducedMotion:"reduce"});
 const owned=(await call(author,endpoint)).items[0],id=owned.id;
 assert.deepEqual((await search(viewer)).items,[]);
 await review(moderator,id);assert.equal((await search(viewer,"dance")).items[0].uploadedBy,author.handle);
 const source=(await call(author,"/api/users/"+author.handle)).posts[0];assert.equal(source.communityGif.id,id);
 const reused=(await call(viewer,"/api/posts","POST",{body:"Synthetic reuse",communityGifId:id},201)).post;assert.equal(reused.communityGif.id,id);
 const quote=(await call(viewer,"/api/posts","POST",{body:"Synthetic quote",communityGifId:id,quoteOfId:source.id},201)).post;assert.equal(quote.communityGif.id,id);assert.equal(quote.quote.communityGif.id,id);
 const reply=(await call(viewer,"/api/posts","POST",{body:"Synthetic reply",communityGifId:id,replyToId:source.id},201)).post;assert.equal(reply.communityGif.id,id);
 const quoteMuted=(await call(viewer,"/api/posts","POST",{body:"Synthetic linked quote",quoteOfId:reused.id},201)).post;
 await call(keyword,"/api/keywords","POST",{phrase:"dance"});
 assert.deepEqual((await search(keyword,"dance",author.handle)).items,[]);
 assert.equal((await call(keyword,"/api/posts/"+source.id)).post.communityGif,null);assert.equal((await call(keyword,"/api/posts/"+quote.id)).post.quote.communityGif,null);
 assert.deepEqual((await call(keyword,"/api/users/"+author.handle+"?tab=media")).posts,[]);
 await bytes(keyword,id,"",404);await bytes(keyword,id,"?post="+source.id,404);await bytes(keyword,id,"?post="+source.id,404,"HEAD");
 await call(bodymute,"/api/keywords","POST",{phrase:"Synthetic reuse"});
 assert.equal((await search(bodymute,"dance")).items[0].id,id);await bytes(bodymute,id);
 assert.equal((await call(bodymute,"/api/posts/"+reused.id)).post.communityGif,null);
 assert.equal((await call(bodymute,"/api/posts/"+quoteMuted.id)).post.quote.communityGif,null);
 assert.ok(!(await call(bodymute,"/api/users/"+viewer.handle+"?tab=media")).posts.some(p=>p.id===reused.id));await bytes(bodymute,id,"?post="+reused.id,404);

 await call(blocker,"/api/users/"+author.handle+"/relate","POST",{action:"block"});
 const blockedThread=await call(blocker,"/api/posts/"+reused.id);assert.equal(blockedThread.post.communityGif,null);await bytes(blocker,id,"",404);

 // Actual mobile home feed: a post-scoped approved GIF loads and loops
 // on first visible foreground entry. The approved picker now uses the same browse protection.
 const autoTarget=(await call(owner,"/api/posts","POST",{body:"Synthetic automatic playback target",communityGifId:id},201)).post;
 for(let n=0;n<4;n++)await call(owner,"/api/posts","POST",{body:("Synthetic spacer "+n+" ").repeat(32)},201);
 const autoCtx=await browser.newContext({viewport:{width:390,height:780},isMobile:true,hasTouch:true,serviceWorkers:"block",reducedMotion:"no-preference"});
 let autoReads=0,autoExternal=0,autoPickerReads=0;
 await autoCtx.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base){autoExternal++;return r.abort();}if(u.pathname===endpoint+"/"+id&&u.searchParams.get("post")===autoTarget.id&&r.request().method()==="GET")autoReads++;if(u.pathname===endpoint+"/"+id&&u.searchParams.get("browse")==="1"&&r.request().method()==="GET")autoPickerReads++;return r.continue();});
 await autoCtx.addCookies([{name:"nl_session",value:bodymute.token,url:base}]);
 const autoPage=await autoCtx.newPage();await autoPage.goto(base);
 const target=autoPage.locator("article.post").filter({hasText:"Synthetic automatic playback target"});
 await target.waitFor();await delay(150);assert.equal(autoReads,0,"offscreen attachment is not fetched before scrolling");
 // Simulate background/foreground visibility with the real browser feed.
 await autoPage.evaluate(()=>{Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>"hidden"});document.dispatchEvent(new Event("visibilitychange"));});
 const media=target.locator('[aria-label="Community GIF"]');await media.scrollIntoViewIfNeeded();await delay(250);
 assert.equal(autoReads,0,"initial load waits while document is hidden");
 await autoPage.evaluate(()=>{delete document.visibilityState;document.dispatchEvent(new Event("visibilitychange"));});
 const picture=media.getByRole("img",{name:"Happy dance"});
 await picture.waitFor();await autoPage.waitForFunction(({id,postId})=>{const img=document.querySelector('img[src="/api/community-gifs/'+id+'?post='+postId+'"]');return img?.complete&&img.naturalWidth>0;},{id,postId:autoTarget.id});
 assert.equal(autoReads,1,"visibility starts exactly one authorized GET");
 assert.equal(await media.getByRole("link",{name:"@"+author.handle}).count(),1);
 const colors=new Set();
 for(let n=0;n<12&&colors.size<2;n++){const snap=await picture.screenshot();colors.add(createHash("sha256").update(snap).digest("hex"));await delay(143+n*11);}
 assert.ok(colors.size>=2,"actual image displays changing frames without tapping Play");
 await autoPage.evaluate(()=>window.scrollTo(0,0));await delay(150);await media.scrollIntoViewIfNeeded();await delay(150);assert.equal(autoReads,1);
 await media.getByRole("button",{name:"Stop animation: Happy dance",exact:true}).click();
 await picture.waitFor({state:"detached"});const replay=media.getByRole("button",{name:"Play GIF: Happy dance",exact:true});
 await target.getByRole("button",{name:"Like, 0 total reactions",exact:true}).click();
 await target.getByRole("button",{name:"Like, 1 total reactions",exact:true}).waitFor();
 await autoPage.evaluate(()=>window.scrollTo(0,0));await media.scrollIntoViewIfNeeded();await replay.waitFor();await delay(150);assert.equal(autoReads,1);
 await replay.click();await picture.waitFor();await autoPage.waitForFunction(({id,postId})=>{const img=document.querySelector('img[src^="/api/community-gifs/'+id+'?post='+postId+'&play="]');return img?.complete&&img.naturalWidth>0;},{id,postId:autoTarget.id});
 assert.equal(autoReads,2,"explicit replay uses fresh authorization");
 await media.getByRole("button",{name:"Report this GIF",exact:true}).click();await picture.waitFor({state:"detached"});
 await media.getByLabel("Report GIF reason").selectOption("spam");await media.getByRole("button",{name:"Submit GIF report",exact:true}).click();await media.getByText("GIF reported.",{exact:true}).waitFor();
 // Normal-motion approved picker: no load until the dialog is visible and
 // foreground. Search/scroll do not replay or select automatically.
 await autoPage.evaluate(()=>window.scrollTo(0,0));
 await autoPage.getByRole("textbox",{name:"Write a post",exact:true}).click();
 await autoPage.evaluate(()=>{Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>"hidden"});document.dispatchEvent(new Event("visibilitychange"));});
 await autoPage.getByRole("button",{name:"Add GIF",exact:true}).first().click();
 const ap=autoPage.getByRole("dialog",{name:"GIF picker"});await ap.getByRole("button",{name:"Attach Happy dance",exact:true}).waitFor();
 const am=ap.locator('.gif-grid [aria-label="Community GIF"]').first();await am.scrollIntoViewIfNeeded();await delay(200);assert.equal(autoPickerReads,0,"background picker does not fetch");
 // Scroll only the picker while backgrounded. Restore visibility in the
 // same browser task as the scroll, before asynchronous observer delivery.
 await ap.getByText("Upload your own GIF",{exact:true}).click();
 // Ensure the synthetic upload form is longer than the viewport even on
 // unusually compact fonts, without changing any media or fetch behavior.
 await ap.evaluate(el=>{el.querySelector("details").style.minHeight="1000px";});
 await am.scrollIntoViewIfNeeded();await delay(100);
 await ap.evaluate(el=>{
   const card=el.querySelector('.gif-grid [aria-label="Community GIF"]'),edge=el.getBoundingClientRect().top+el.clientTop;
   el.scrollTop+=card.getBoundingClientRect().bottom-edge+4;
   const box=card.getBoundingClientRect();
   if(!(box.bottom>0&&box.top<window.innerHeight&&box.bottom<=edge))throw new Error("Synthetic picker card must intersect the outer viewport but be clipped by the dialog");
   delete document.visibilityState;document.dispatchEvent(new Event("visibilitychange"));
 });
 await delay(200);assert.equal(autoPickerReads,0,"foreground but clipped picker card is not fetched");
 await am.scrollIntoViewIfNeeded();
 await autoPage.waitForFunction(id=>{const img=document.querySelector('[role=dialog] img[src="/api/community-gifs/'+id+'?browse=1"]');return img?.complete&&img.naturalWidth>0;},id);
 assert.equal(autoPickerReads,1);assert.equal(await ap.getByRole("button",{name:"Preview Happy dance",exact:true}).count(),0);
 const pickerColors=new Set(),pickerImage=am.getByRole("img",{name:"Happy dance"});
 for(let n=0;n<12&&pickerColors.size<2;n++){const snap=await pickerImage.screenshot();pickerColors.add(createHash("sha256").update(snap).digest("hex"));await delay(143+n*11);}
 assert.ok(pickerColors.size>=2,"approved picker GIF actually animates without Preview");
 await am.getByRole("button",{name:"Report this GIF",exact:true}).waitFor();
 await ap.getByRole("textbox",{name:"Search community GIFs"}).fill("dance");await ap.getByRole("button",{name:"Search",exact:true}).click();
 await ap.getByRole("button",{name:"Attach Happy dance",exact:true}).waitFor();await delay(150);assert.equal(autoPickerReads,1,"same result search never reloads the displayed GIF");
 await ap.getByRole("button",{name:"Close",exact:true}).click();await ap.waitFor({state:"detached"});
 assert.equal(await autoPage.getByRole("button",{name:"Remove GIF",exact:true}).count(),0,"opening and browsing does not attach");
 assert.equal(autoExternal,0,"automatic GIF activity did not contact third parties");await autoCtx.close();
 const blockedCtx=await browser.newContext({viewport:{width:390,height:780},serviceWorkers:"block",reducedMotion:"no-preference"});
 let blockedReads=0;await blockedCtx.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base)return r.abort();if(u.pathname===endpoint+"/"+id)blockedReads++;return r.continue();});
 await blockedCtx.addCookies([{name:"nl_session",value:blocker.token,url:base}]);const blockedPage=await blockedCtx.newPage();await blockedPage.goto(base+"/p/"+autoTarget.id);
 await blockedPage.locator("article.post").filter({hasText:"Synthetic automatic playback target"}).waitFor();assert.equal(await blockedPage.locator('[aria-label="Community GIF"]').count(),0);await delay(200);assert.equal(blockedReads,0,"blocked GIF is absent and not fetched");await blockedCtx.close();


 await ctx.clearCookies();await ctx.addCookies([{name:"nl_session",value:viewer.token,url:base}]);await page.goto(base);

 const reduced=page.locator("article.post").filter({hasText:"Synthetic automatic playback target"}).locator('[aria-label="Community GIF"]');await reduced.scrollIntoViewIfNeeded();
 await reduced.getByRole("button",{name:"Play GIF: Happy dance",exact:true}).waitFor();await delay(250);assert.equal(plays,0,"reduced-motion viewer sees only manual Play, even in viewport");
 await page.evaluate(()=>window.scrollTo(0,0));
 await page.getByRole("textbox",{name:"Write a post",exact:true}).click();await page.getByRole("button",{name:"Add GIF",exact:true}).first().click();await dialog.getByRole("heading",{name:"Giv’er community GIFs"}).waitFor();
 await dialog.getByRole("textbox",{name:"Search community GIFs"}).fill("dance");await dialog.getByRole("button",{name:"Search",exact:true}).click();
 await dialog.getByRole("button",{name:"Attach Happy dance",exact:true}).waitFor();
 const pm=dialog.locator('.gif-grid [aria-label="Community GIF"]').first();await pm.scrollIntoViewIfNeeded();
 await page.waitForFunction(id=>{const img=document.querySelector('[role=dialog] img[src="/api/community-gifs/'+id+'?browse=1&still=1"]');return img?.complete&&img.naturalWidth>0;},id);
 assert.equal(await dialog.getByRole("button",{name:"Preview Happy dance",exact:true}).count(),0);
 assert.deepEqual(reducedPickerQueries,["?browse=1&still=1"],"reduced-motion picker fetches only the authorized first frame once");
 await pm.getByRole("button",{name:"Report this GIF",exact:true}).waitFor();
 await dialog.getByRole("button",{name:"Attach Happy dance",exact:true}).click();await page.getByRole("button",{name:"Play GIF: Happy dance",exact:true}).first().waitFor();
 await page.getByRole("textbox",{name:"Write a post"}).fill("Synthetic web reuse");
 await page.getByRole("button",{name:"Full Send",exact:true}).first().click();
 await page.locator("article.post").filter({hasText:"Synthetic web reuse"}).waitFor();
 const browserPost=(await call(viewer,"/api/users/"+viewer.handle)).posts.find(p=>p.body==="Synthetic web reuse");assert.equal(browserPost.communityGif.id,id);
 const replyRoot=page.locator("article.post").filter({hasText:"Synthetic web reuse"});await replyRoot.getByRole("button",{name:/^Reply [0-9]+$/}).click();
 await replyRoot.getByRole("textbox",{name:"Write a reply",exact:true}).fill("Synthetic GIF reply picker");
 await replyRoot.getByRole("button",{name:"Add GIF",exact:true}).click();
 await dialog.getByRole("button",{name:"Attach Happy dance",exact:true}).waitFor();
 const rm=dialog.locator('.gif-grid [aria-label="Community GIF"]').first();await rm.scrollIntoViewIfNeeded();
 await page.waitForFunction(id=>{const img=document.querySelector('[role=dialog] img[src="/api/community-gifs/'+id+'?browse=1&still=1"]');return img?.complete&&img.naturalWidth>0;},id);
 assert.equal(await dialog.getByRole("button",{name:"Preview Happy dance",exact:true}).count(),0);
 await dialog.getByRole("button",{name:"Attach Happy dance",exact:true}).click();
 const gifReply=page.waitForResponse(res=>res.url().endsWith("/api/posts")&&res.request().method()==="POST"&&res.status()===201);
 await replyRoot.getByRole("button",{name:"Reply",exact:true}).click();await gifReply;
 assert.ok((await call(viewer,"/api/posts/"+browserPost.id)).replies.some(p=>p.body==="Synthetic GIF reply picker"&&p.communityGif.id===id));
 assert.equal(external,0,"community library did not contact provider");
 await page.goto(base+"/community-gifs?uploader="+author.handle);await page.getByText("GIFs uploaded by @"+author.handle,{exact:false}).waitFor();
 await page.getByText("Happy dance",{exact:true}).first().waitFor();
 const browseMedia=page.locator('[aria-label="Community GIF"]').first();await browseMedia.scrollIntoViewIfNeeded();
 const stillImg=browseMedia.getByRole("img",{name:"Happy dance"});await stillImg.waitFor();
 await page.waitForFunction(id=>{const img=document.querySelector('img[src="/api/community-gifs/'+id+'?browse=1&still=1"]');return img?.complete&&img.naturalWidth>0;},id);
 assert.equal(await page.getByRole("button",{name:"Preview Happy dance",exact:true}).count(),0);
 await browseMedia.getByRole("button",{name:"Report this GIF",exact:true}).waitFor();
 // A normal-motion standalone browser loads only after visible foreground entry.
 const browseCtx=await browser.newContext({viewport:{width:390,height:780},isMobile:true,hasTouch:true,reducedMotion:"no-preference",serviceWorkers:"block"});
 let browseReads=0,browseExternal=0;
 await browseCtx.addCookies([{name:"nl_session",value:viewer.token,url:base}]);
 await browseCtx.addInitScript(()=>Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>"hidden"}));
 await browseCtx.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base){browseExternal++;return r.abort();}if(u.pathname===endpoint+"/"+id&&u.searchParams.get("browse")==="1")browseReads++;return r.continue();});
 const bp=await browseCtx.newPage();await bp.goto(base+"/community-gifs?uploader="+author.handle);
 await bp.getByText("Happy dance",{exact:true}).first().waitFor();const bm=bp.locator('[aria-label="Community GIF"]').first();await bm.scrollIntoViewIfNeeded();
 await delay(200);assert.equal(browseReads,0);
 await bp.setViewportSize({width:390,height:200});await bp.evaluate(()=>window.scrollTo(0,0));
 await bp.waitForFunction(()=>document.querySelector('.gif-grid [aria-label="Community GIF"]')?.getBoundingClientRect().top>=window.innerHeight);
 await bp.evaluate(()=>{delete document.visibilityState;document.dispatchEvent(new Event("visibilitychange"));});
 await delay(200);assert.equal(browseReads,0,"standalone grid outside viewport is not fetched in foreground");
 await bp.setViewportSize({width:390,height:780});await bm.scrollIntoViewIfNeeded();
 await bp.waitForFunction(id=>{const img=document.querySelector('img[src="/api/community-gifs/'+id+'?browse=1"]');return img?.complete&&img.naturalWidth>0;},id);
 assert.equal(browseReads,1);assert.equal(await bp.getByRole("button",{name:"Preview Happy dance",exact:true}).count(),0);
 await bp.evaluate(()=>{window.scrollTo(0,document.body.scrollHeight);document.dispatchEvent(new Event("visibilitychange"));});await bm.scrollIntoViewIfNeeded();await delay(200);assert.equal(browseReads,1);
 await bm.getByRole("button",{name:"Stop animation: Happy dance",exact:true}).click();
 await bp.waitForFunction(id=>{const img=document.querySelector('img[src="/api/community-gifs/'+id+'?browse=1&still=1"]');return img?.complete&&img.naturalWidth>0;},id);assert.equal(browseReads,2);
 assert.equal(browseExternal,0);await browseCtx.close();
 await call(viewer,"/api/reports","POST",{targetType:"community_gif",gifId:id,category:"spam"},201);
 const ordinaryBefore=(await call(moderator,"/api/moderation?category=spam")).reports.find(x=>x.reporter_handle===viewer.handle);assert.ok(ordinaryBefore);await bytes(moderator,id,"?report="+ordinaryBefore.id);
 await call(owner,"/api/keywords","POST",{phrase:"dance"});
 const mutedReviewer=(await call(owner,"/api/moderation?category=spam")).reports.find(x=>x.id===ordinaryBefore.id);assert.equal(mutedReviewer.community_gif_id,null);assert.equal(mutedReviewer.community_gif_actionable,true);await bytes(owner,id,"?report="+ordinaryBefore.id,404);
 // Withdraw public listing: other posts stay but no GIF IDs, no byte access.
 await call(author,endpoint+"/"+id+"?unlist=1","DELETE");
 assert.deepEqual((await search(viewer)).items,[]);
 const after=(await call(viewer,"/api/posts/"+reused.id)).post;assert.equal(after.communityGif??null,null);
 const ownAfter=(await call(author,"/api/posts/"+source.id)).post;assert.equal(ownAfter.communityGif.id,id);assert.equal(ownAfter.communityGif.uploadedBy,null);
 await bytes(viewer,id,"",404);await bytes(author,id,"?browse=1&still=1",404);await bytes(viewer,id,"?post="+source.id);
 // Fresh feed render after withdrawal must not request formerly approved reuse.
 await page.goto(base);const withdrawnPost=page.locator("article.post").filter({hasText:"Synthetic automatic playback target"});await withdrawnPost.scrollIntoViewIfNeeded();assert.equal(await withdrawnPost.locator('[aria-label="Community GIF"]').count(),0);

 await bytes(moderator,id,"?report="+ordinaryBefore.id,404);
 const withdrawn=(await call(moderator,"/api/moderation?category=spam")).reports.find(x=>x.id===ordinaryBefore.id);assert.equal(withdrawn.community_gif_id,null);assert.equal(withdrawn.community_gif_actionable,true);
 // Private owner upload: no review/byte or public search until attached.
 await upload(priv,{listed:false,credit:false,rights:false,delay:15,expect:400});
 const ownPrivate=(await upload(priv,{listed:false,credit:false,delay:15})).id;
 await review(moderator,ownPrivate,"approve",404);await bytes(moderator,ownPrivate,"?review=1",404);
 await call(priv,endpoint+"/"+ownPrivate,"POST",{contribute:true,rights:true,credit:true,title:"Private test",tags:[]},403);
 const privatePost=(await call(priv,"/api/posts","POST",{communityGifId:ownPrivate},201)).post;assert.equal(privatePost.communityGif.status,"pending");
 await review(moderator,ownPrivate);await bytes(viewer,ownPrivate,"?post="+privatePost.id,404);
 assert.deepEqual((await search(viewer)).items,[]);
 await call(viewer,"/api/users/"+priv.handle+"/relate","POST",{action:"follow"});await call(priv,"/api/users/"+viewer.handle+"/relate","POST",{action:"approve"});
 await bytes(viewer,ownPrivate,"?post="+privatePost.id);assert.equal((await call(viewer,"/api/posts/"+privatePost.id)).post.communityGif.id,ownPrivate);
 await call(viewer,"/api/posts","POST",{body:"Synthetic unauthorized private asset reuse",communityGifId:ownPrivate},400);
 await call(viewer,"/api/reports","POST",{targetType:"community_gif",gifId:ownPrivate,postId:privatePost.id,category:"child_safety"},201);
 await bytes(viewer,ownPrivate,"?post="+privatePost.id,404);await bytes(priv,ownPrivate,"",404);assert.equal((await call(viewer,"/api/posts/"+privatePost.id)).post.communityGif,null);
 await ctx.close();
 // Reporter account deletion must not orphan a hidden child referral. Ordinary
 // reporter deletion cascades its report and does not hide a public GIF.
 const childGif=(await upload(contributor,{delay:18})).id;await review(owner,childGif);
 await call(ordinary,"/api/reports","POST",{targetType:"community_gif",gifId:childGif,category:"spam"},201);
 await call(ordinary,"/api/account","DELETE",{password:fixturePassword,confirmed:true});
 assert.ok((await search(viewer)).items.some(g=>g.id===childGif));
 assert.ok(!(await call(moderator,"/api/moderation?category=spam")).reports.some(r=>r.community_gif_id===childGif));
 await call(reporter,"/api/reports","POST",{targetType:"community_gif",gifId:childGif,category:"child_safety"},201);
 await call(reporter,"/api/account","DELETE",{password:fixturePassword,confirmed:true});
 assert.equal((await call(contributor,"/api/me")).user.handle,contributor.handle);
 const cases=(await call(owner,"/api/moderation?category=child_safety")).reports;
 let retained;for(const item of cases){const candidate=await call(owner,"/api/admin/child-safety-holds?report="+item.id);if(candidate.attachments?.some(a=>a.id===childGif))retained=item;}
 assert.ok(retained,"anonymous referral remains triageable");assert.equal(retained.reporter_handle,"");assert.equal(retained.community_gif_id,null);await bytes(contributor,childGif,"",404);
 const now=Date.now(),held=await call(owner,"/api/admin/child-safety-holds","POST",{action:"create",reportId:retained.id,mediaIds:[childGif],authority:"Synthetic authority",rationale:"Synthetic necessary animation",lawfulUntil:new Date(now+3*86400000).toISOString().slice(0,10),reviewOn:new Date(now+86400000).toISOString().slice(0,10),confirmed:true},201);
 await call(owner,"/api/admin/child-safety-holds","POST",{action:"dispose",caseId:held.caseId,authority:"Synthetic authority",rationale:"Synthetic disposition",earlyReleaseBasis:"Synthetic approval",confirmed:true});await bytes(contributor,childGif,"",404);
 const noHoldGif=(await upload(contributor,{delay:19})).id;await review(owner,noHoldGif);await call(reportertwo,"/api/reports","POST",{targetType:"community_gif",gifId:noHoldGif,category:"child_safety"},201);await call(reportertwo,"/api/account","DELETE",{password:fixturePassword,confirmed:true});
 const casesTwo=(await call(owner,"/api/moderation?category=child_safety")).reports;let noHold;for(const item of casesTwo.filter(x=>["open","reviewing"].includes(x.status))){const candidate=await call(owner,"/api/admin/child-safety-holds?report="+item.id);if(candidate.attachments?.some(a=>a.id===noHoldGif))noHold=item;}
 assert.ok(noHold);await call(owner,"/api/admin/child-safety-holds","POST",{action:"dismiss",reportId:noHold.id,rationale:"Synthetic no-hold review",confirmed:true});await bytes(contributor,noHoldGif,"",404);assert.ok(!(await call(owner,"/api/moderation?category=child_safety")).reports.some(x=>x.id===noHold.id));
 const pending=(await upload(contributor,{delay:20})).id;
 await call(contributor,"/api/me","PATCH",{visibility:"approved"});
 await bytes(owner,pending,"?review=1",404);await review(owner,pending,"approve",404);
 await call(contributor,"/api/me","PATCH",{visibility:"public"});await bytes(owner,pending,"?review=1",404);
 // Self moderation denied; emergency pause preserves owner removal only.
 const ownModerator=(await upload(moderator,{delay:21})).id;assert.ok(!(await call(moderator,"/api/moderation/community-gifs")).items.some(x=>x.id===ownModerator));await bytes(moderator,ownModerator,"?review=1",404);await review(moderator,ownModerator,"approve",404);
 await review(owner,ownModerator);await call(viewer,"/api/reports","POST",{targetType:"community_gif",gifId:ownModerator,category:"spam"},201);const selfReport=(await call(moderator,"/api/moderation?category=spam")).reports.find(x=>x.target_handle===moderator.handle);assert.equal(selfReport.community_gif_id,null);assert.equal(selfReport.community_gif_actionable,true);await bytes(moderator,ownModerator,"?report="+selfReport.id,404);
 await call(moderator,"/api/moderation/"+selfReport.id,"POST",{action:"dismiss",note:"Synthetic self dismissal"},403);
 await call(reviewer,"/api/moderation/"+selfReport.id,"POST",{action:"review"});const peerReport=(await call(reviewer,"/api/moderation?category=spam")).reports.find(x=>x.id===selfReport.id);assert.equal(peerReport.community_gif_id,ownModerator);await bytes(reviewer,ownModerator,"?report="+selfReport.id);
 await stop();env.GIVER_COMMUNITY_GIFS_ENABLED="0";await start();
 const paused=await call(moderator,endpoint);assert.equal(paused.enabled,false);assert.equal(paused.items[0].id,ownModerator);assert.equal(paused.items[0].title,"");assert.deepEqual(paused.items[0].tags,[]);
 await bytes(moderator,ownModerator,"",404);const pausedReport=(await call(reviewer,"/api/moderation?category=spam")).reports.find(x=>x.id===selfReport.id);assert.equal(pausedReport.community_gif_id,null);assert.equal(pausedReport.community_gif_actionable,true);await bytes(reviewer,ownModerator,"?report="+selfReport.id,404);await call(moderator,endpoint,"POST",{q:""},404);await upload(moderator,{delay:22,expect:404});
 await call(moderator,endpoint+"/"+ownModerator,"DELETE");assert.deepEqual((await call(moderator,endpoint)).items,[]);
 await stop();env.GIVER_COMMUNITY_GIFS_ENABLED="1";await start();
 // Reopen only the disposable fixture, fill quotas with original normalized fixture bytes (no real data).
 const payload=await bytes(author,id);
 const png=await sharp({create:{width:32,height:32,channels:3,background:"#123456"}}).png().toBuffer();
 async function ordinaryUpload(user,path="/api/media"){
   const f=new FormData();f.set("file",new Blob([png],{type:"image/png"}),"synthetic.png");const jar=user.cookies;
   const r=await fetch(base+path,{method:"POST",body:f,headers:{cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin","x-csrf-token":decodeURIComponent(jar.get("nl_csrf")??"")}});return {...await r.json(),status:r.status};
 }
 const originalAvatar=await ordinaryUpload(owner,"/api/me/avatar");assert.equal(originalAvatar.status,201);
 await stop();let admissionDb=new PGlite(join(dir,"db"));let count;try{count=(await admissionDb.query("select count(*)::int as n from media")).rows[0].n;}finally{await admissionDb.close();}
 env.MAX_MEDIA_COUNT=String(count+1);await start();
 const race=await Promise.all([ordinaryUpload(owner),upload(quota,{delay:25,expect:null})]);assert.deepEqual(race.map(x=>x.status).sort(),[201,507]);
 const replaced=await ordinaryUpload(owner,"/api/me/avatar");assert.equal(replaced.status,201);assert.notEqual(replaced.avatarId,originalAvatar.avatarId);
 await stop();admissionDb=new PGlite(join(dir,"db"));let usedBytes;
 try{const [usage]=(await admissionDb.query("select count(*)::int as n,coalesce(sum(octet_length(bytes)),0)::int as bytes from media")).rows;assert.equal(usage.n,count+1);usedBytes=usage.bytes;assert.equal((await admissionDb.query("select 1 from media where id=$1",[originalAvatar.avatarId])).rows.length,0);}finally{await admissionDb.close();}
 delete env.MAX_MEDIA_COUNT;
 const photoSize=(await sharp(png).rotate().resize({width:1600,height:1600,fit:"inside",withoutEnlargement:true}).webp({quality:82}).toBuffer()).length;
 env.MAX_MEDIA_BYTES=String(usedBytes+Math.max(photoSize,payload.length)+8);await start();
 const byteRace=await Promise.all([ordinaryUpload(owner),upload(quota,{delay:26,expect:null})]);assert.deepEqual(byteRace.map(x=>x.status).sort(),[201,507]);
 await stop();admissionDb=new PGlite(join(dir,"db"));try{const [usage]=(await admissionDb.query("select count(*)::int as n,coalesce(sum(octet_length(bytes)),0)::int as bytes from media")).rows;assert.equal(usage.n,count+2);assert.ok(usage.bytes<=Number(env.MAX_MEDIA_BYTES));}finally{await admissionDb.close();}
 delete env.MAX_MEDIA_BYTES;
 const check=new PGlite(join(dir,"db"));
 let pendingQuota,blockerPending;
 try{
   for(let i=0;i<24;i++){const x=randomUUID();if(i===0)blockerPending=x;await check.query("insert into media(id,owner_id,mime,bytes,width,height,review_status,community_gif) values($1,$2,'image/webp',$3,1,1,'pending',true)",[x,blocker.id,payload]);await check.query("insert into community_gifs(media_id,sha256,frames,duration_ms) values($1,$2,2,240)",[x,randomBytes(32).toString("hex")]);}
 }finally{await check.close();}
 await start();const quotaBefore=await call(blocker,endpoint);assert.equal(quotaBefore.items.length,24);
 assert.ok(quotaBefore.items.some(x=>x.id===blockerPending));
 const twentyFifth=(await upload(blocker,{delay:23,title:"Synthetic quota boundary"})).id;
 const quotaFull=await call(blocker,endpoint);assert.equal(quotaFull.items.length,25);
 assert.equal(new Set(quotaFull.items.map(x=>x.id)).size,25);
 assert.ok(quotaFull.items.some(x=>x.id===twentyFifth&&x.status==="pending"&&x.reviewQueued));
 assert.ok(quotaFull.items.some(x=>x.id===blockerPending));
 const otherMine=await call(viewer,endpoint);assert.ok(!otherMine.items.some(x=>x.id===twentyFifth||x.id===blockerPending));
 await bytes(viewer,twentyFifth,"",404);

 const quotaCtx=await browser.newContext({viewport:{width:390,height:780},serviceWorkers:"block"});
 await quotaCtx.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await quotaCtx.addCookies([{name:"nl_session",value:blocker.token,url:base}]);
 const quotaPage=await quotaCtx.newPage();await quotaPage.goto(base+"/community-gifs");
 await quotaPage.getByRole("button",{name:"My GIFs",exact:true}).click();
 await quotaPage.getByText("Synthetic quota boundary · Awaiting review",{exact:true}).waitFor();
 assert.equal(await quotaPage.getByRole("button",{name:"Delete GIF",exact:true}).count(),25);
 // Exact reported entry point: contribute another GIF when the account
 // already has 25; explicit rights, pending review and privacy remain.
 await quotaPage.getByText("Upload your own GIF",{exact:true}).click();
 assert.equal(await quotaPage.getByText("25-upload member limit",{exact:false}).count(),0);
 await quotaPage.getByLabel("Choose GIF").setInputFiles({name:"over-old-cap.gif",mimeType:"image/gif",buffer:gif(24)});
 await quotaPage.getByLabel("I made this GIF",{exact:false}).check();
 await quotaPage.getByLabel("Contribute to the searchable Giv’er",{exact:false}).check();
 await quotaPage.getByLabel("Title",{exact:true}).fill("Synthetic above old limit");
 const twentySixthResponse=quotaPage.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname===endpoint);
 await quotaPage.getByRole("button",{name:"Submit GIF for review",exact:true}).click();
 const admitted=await twentySixthResponse;assert.equal(admitted.status(),201);
 const twentySixth=(await admitted.json()).id;
 await quotaPage.getByText("Synthetic above old limit · Awaiting review",{exact:true}).waitFor();
 assert.equal(await quotaPage.getByRole("button",{name:"Delete GIF",exact:true}).count(),26);
 const allMine=(await call(blocker,endpoint)).items;
 assert.equal(allMine.length,26);assert.equal(new Set(allMine.map(x=>x.id)).size,26);
 assert.ok(allMine.some(x=>x.id===blockerPending)&&allMine.some(x=>x.id===twentySixth&&x.reviewQueued));
 await bytes(viewer,twentySixth,"",404);
 await quotaCtx.close();
 // Pausing must still allow the owner to manage all 26 items, without titles or bytes.
 await stop();env.GIVER_COMMUNITY_GIFS_ENABLED="0";await start();
 const pausedFull=await call(blocker,endpoint);assert.equal(pausedFull.enabled,false);assert.equal(pausedFull.items.length,26);
 assert.ok(pausedFull.items.every(x=>x.title===""&&x.tags.length===0&&!x.credit&&!x.reviewQueued));
 await bytes(blocker,twentyFifth,"",404);
 await stop();env.GIVER_COMMUNITY_GIFS_ENABLED="1";const full=new PGlite(join(dir,"db"));
 try{
   const [{n}]=(await full.query("select count(*)::int as n from media where community_gif")).rows;
   // Fill the site-wide cap without a hidden per-member allocation.
   const eligible=new Set((await full.query("select id from users where visibility='public' and age_band='adult' and not suspended")).rows.map(x=>x.id));
   const seedAccounts=Object.values(users).filter(u=>eligible.has(u.id)&&u.id!==viewer.id&&u.id!==moderator.id&&u.id!==blocker.id);
   for(let i=n;i<199;i++){
     const account=seedAccounts[0];assert.ok(account);
     const x=randomUUID();await full.query("insert into media(id,owner_id,mime,bytes,width,height,review_status,community_gif) values($1,$2,'image/webp',$3,1,1,'pending',true)",[x,account.id,payload]);
     await full.query("insert into community_gifs(media_id,sha256,frames,duration_ms,listed,title) values($1,$2,2,240,$3,$4)",[x,randomBytes(32).toString("hex"),i===n,i===n?"Synthetic pending":""]);if(i===n)pendingQuota=x;
   }
   await full.query("insert into rate_events(bucket,created_at) select $1,now() from generate_series(1,100)",["community-gif-personal-daily:"+author.id]);
 }finally{await full.close();}

 await start();
 // Two users compete for the last globally available slot. Admission may
 // reject an overlapping decoder/body with 429 before the global gate runs.
 const finalRace=await Promise.all([upload(users.globalracerone,{delay:31,expect:null}),upload(users.globalracertwo,{delay:32,expect:null})]);
 assert.equal(finalRace.filter(r=>r.status===201).length,1);
 assert.ok(finalRace.some(r=>r.status===429||r.status===507));
 const loser=finalRace[0].status===201?users.globalracertwo:users.globalracerone;
 await upload(loser,{delay:33,expect:507});
 await upload(viewer,{delay:24,expect:507});await bytes(author,id,"",429);await bytes(author,id,"",200,"HEAD");await bytes(blocker,blockerPending);
 // An actual 429 from the authorized member cap leaves a friendly retry
 // control and no image; scroll/visibility do not repeatedly auto-request.
 const capCtx=await browser.newContext({viewport:{width:390,height:780},serviceWorkers:"block",reducedMotion:"no-preference"});let capReads=0;
 await capCtx.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base)return r.abort();if(u.pathname===endpoint+"/"+id&&u.searchParams.get("post")===source.id&&r.request().method()==="GET")capReads++;return r.continue();});
 await capCtx.addCookies([{name:"nl_session",value:author.token,url:base}]);const capPage=await capCtx.newPage();await capPage.goto(base+"/p/"+source.id);
 const capMedia=capPage.locator('[aria-label="Community GIF"]').first();await capMedia.scrollIntoViewIfNeeded();await capMedia.getByText("GIF no longer available or could not load.",{exact:true}).waitFor();
 await capMedia.getByRole("button",{name:"Play GIF",exact:true}).waitFor();assert.equal(await capMedia.locator("img").count(),0);
 await capPage.evaluate(()=>{window.scrollTo(0,0);document.dispatchEvent(new Event("visibilitychange"));});await capMedia.scrollIntoViewIfNeeded();await delay(200);assert.equal(capReads,1,"failed automatic GIF does not retry");
 await capCtx.close();await stop();const capacityDb=new PGlite(join(dir,"db"));try{assert.equal((await capacityDb.query("select count(*)::int as n from media where community_gif")).rows[0].n,200,"last-slot race never exceeds global cap");await capacityDb.query("insert into rate_events(bucket,created_at) select 'community-gif-global-daily',now() from generate_series(1,500)");}finally{await capacityDb.close();}
 await start();await bytes(blocker,blockerPending,"",429);await bytes(author,id,"",200,"HEAD");await bytes(moderator,pendingQuota,"?review=1",200);
 await review(owner,twentyFifth);await bytes(viewer,twentyFifth,"?browse=1&still=1",429);
 const browseCap=await browser.newContext({viewport:{width:390,height:780},serviceWorkers:"block",reducedMotion:"reduce"});let browseCapReads=0;
 await browseCap.addCookies([{name:"nl_session",value:viewer.token,url:base}]);
 await browseCap.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base)return r.abort();if(u.pathname===endpoint+"/"+twentyFifth&&u.searchParams.get("browse")==="1")browseCapReads++;return r.continue();});
 const bcp=await browseCap.newPage();await bcp.goto(base+"/community-gifs");await bcp.getByText("Synthetic quota boundary",{exact:true}).waitFor();
 const bc= bcp.locator('[aria-label="Community GIF"]').first();await bc.scrollIntoViewIfNeeded();await bc.getByText("GIF no longer available or could not load. Playback capacity may have been reached. Try again later.",{exact:true}).waitFor();
 await bcp.evaluate(()=>{window.scrollTo(0,0);document.dispatchEvent(new Event("visibilitychange"));});await bc.scrollIntoViewIfNeeded();await delay(200);assert.equal(browseCapReads,1);assert.equal(await bc.locator("img").count(),0);
 await bcp.goto(base);await bcp.getByRole("textbox",{name:"Write a post",exact:true}).click();await bcp.getByRole("button",{name:"Add GIF",exact:true}).first().click();
 const capPicker=bcp.getByRole("dialog",{name:"GIF picker"});await capPicker.getByRole("button",{name:"Attach Synthetic quota boundary",exact:true}).waitFor();
 const capCard=capPicker.locator('.gif-grid [aria-label="Community GIF"]').first();await capCard.scrollIntoViewIfNeeded();await capCard.getByText("GIF no longer available or could not load. Playback capacity may have been reached. Try again later.",{exact:true}).waitFor();
 assert.equal(await capCard.locator("img").count(),0);assert.equal(browseCapReads,2);await delay(200);assert.equal(browseCapReads,2,"picker cap failure does not retry");
 await capPicker.getByRole("button",{name:"Close",exact:true}).click();await browseCap.close();
 console.log("Actual mobile approved GIF picker: foreground/viewport and clipped-dialog loading without Preview, normal animation, reduced-motion first frame, same-result no duplicate GET, report, explicit Attach and reply, cap placeholder/no retry; private owner preview unchanged.");
 console.log("Actual standalone mobile browse: automatic approved GIF, no Preview, reduced-motion first frame, foreground/viewport gate, no duplicate scroll GET, Stop animation first frame, shared global cap placeholder and no retry.");
 console.log("Actual Chromium community GIF composer: explicit rights/listing/tag/upload, no external providers, viewport-gated autoplay/loop/stop/replay/report, reduced-motion manual mode, no retries after real member/global caps, search/automatic approved picker/explicit attach, uploader gallery, standalone reuse. API quote/reply, block, unlist source remains private-to-post, private draft review, approved follower, unauthorized reuse and child report fail closed. Member boundary 24 to 26 via the actual mobile library, complete private and paused owner lists, global last-slot upload race and storage capacity and daily public playback cap deny further requests; separate staff review reserve still works. Reporter deletion, keyword parity, withdrawal, self-review, emergency pause management, and concurrent shared count/byte admission verified.");
}catch(e){console.error(log.slice(-18000));throw e;}finally{await browser?.close();await stop();await rm(dir,{recursive:true,force:true});}
