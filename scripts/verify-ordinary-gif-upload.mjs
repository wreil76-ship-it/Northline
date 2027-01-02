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

const dir=await mkdtemp(join(tmpdir(),"giver-ordinary-gif-fixture-"));
const db=new PGlite(join(dir,"db")),users={};
try {
 await db.exec("create table schema_migrations (name text primary key)");
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations(name) values($1)",[f]);}
 for(const label of ["owner","moderator","author","viewer"]){
   const handle="gif"+label,id=randomUUID(),token=randomBytes(32).toString("base64url");
   users[label]={id,handle,token,cookies:new Map([["nl_session",token]])};
   await db.query("insert into users(id,handle,display_name,email,password_hash,province,visibility,role,age_band,age_declared_at,created_at) values($1,$2,$3,$4,$7,'Ontario, Canada',$5,$6,'adult',now(),now()-interval '48 hours')",[id,handle,"Synthetic "+label,handle+"@fixture.invalid",label==="private"?"approved":"public",["owner","moderator","reviewer"].includes(label)?"moderator":"user",fixtureHash]);
   await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
 // Already at the former account quota before selecting an ordinary GIF.
 // Seed only synthetic normalized still memes, not member or production data.
 for(let i=0;i<25;i++){
   const bytes=await sharp({create:{width:8,height:8,channels:3,background:{r:i*5,g:40,b:90}}}).webp({quality:82}).toBuffer();
   const id=randomUUID();
   await db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,review_status,community_gif,community_kind) values($1,$2,'image/webp',$3,8,8,true,'pending',true,'meme')",[id,users.author.id,bytes]);
   await db.query("insert into community_gifs(media_id,sha256,frames,duration_ms,kind) values($1,$2,1,0,'meme')",[id,createHash("sha256").update(bytes).digest("hex")]);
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

const endpoint="/api/community-gifs";
try{
 await start();for(const user of Object.values(users))await call(user,"/api/me");
 const {author,viewer,moderator}=users;
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
 const ctx=await browser.newContext({viewport:{width:390,height:780},isMobile:true,hasTouch:true,serviceWorkers:"block",reducedMotion:"no-preference"});
 let uploads=0, photos=0, external=0;
 await ctx.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base){external++;return r.abort();}if(r.request().method()==="POST"&&u.pathname===endpoint)uploads++;if(r.request().method()==="POST"&&u.pathname==="/api/media")photos++;return r.continue();});
 await ctx.addCookies([{name:"nl_session",value:author.token,url:base}]);
 const page=await ctx.newPage();await page.goto(base);
 const draft=page.getByRole("textbox",{name:"Write a post",exact:true});
 await draft.click();await draft.fill("Ordinary animated GIF");
 const composer=page.locator(".composer").first();
 const media=composer.getByRole("button",{name:"Add photo/video",exact:true});
 const send=composer.getByRole("button",{name:"Full Send",exact:true});
 const fixture=await sharp(Buffer.concat([Buffer.alloc(48*48*3,0),Buffer.alloc(48*48*3,255)]),{raw:{width:48,height:96,channels:3,pageHeight:48}}).gif({loop:0,delay:[400,400]}).toBuffer();
 const jpeg=await sharp({create:{width:48,height:48,channels:3,background:"red"}}).jpeg().toBuffer();
 const choose=async files=>{const event=page.waitForEvent("filechooser");await media.click();await (await event).setFiles(files);};
 await choose([{name:"movie.gif",mimeType:"image/gif",buffer:fixture},{name:"still.jpg",mimeType:"image/jpeg",buffer:jpeg}]);
 await composer.getByRole("alert").filter({hasText:"Choose one GIF"}).waitFor();
 assert.equal(uploads,0);assert.equal(photos,0);
 await choose({name:"too-large.gif",mimeType:"image/gif",buffer:Buffer.alloc(4*1024*1024+1)});
 await composer.getByRole("alert").filter({hasText:"4 MiB"}).waitFor();assert.equal(uploads,0);
 // Genuine signature even when browser's MIME and extension are BOTH wrong.
 await choose({name:"disguised.jpg",mimeType:"image/jpeg",buffer:fixture});
 const rights=composer.getByLabel("I made this GIF or have permission to share it.");
 await rights.waitFor();assert.equal(await send.isDisabled(),true);
 assert.equal(await media.isDisabled(),true);assert.equal(uploads,0);assert.equal(photos,0);
 assert.equal(await composer.locator("img").count(),0,"raw unvalidated GIF not decoded/cycled by browser");
 await rights.check();assert.equal(await send.isEnabled(),true);
 const posted=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/posts");
 await send.click();const response=await posted;assert.equal(response.status(),201);
 const {post}=await response.json();const id=post.communityGif.id;assert.equal(post.communityGif.status,"pending");assert.equal(uploads,1);assert.equal(photos,0);
 const own=(await call(author,endpoint)).items.find(x=>x.id===id);
 assert.equal((await call(author,endpoint+"?kind=meme")).items.length,25);
 assert.equal(own.listed,false);assert.equal(own.credit,false);assert.equal(own.reviewQueued,true);
 assert.deepEqual((await call(viewer,endpoint,"POST",{q:""})).items,[]);
 assert.ok((await call(moderator,"/api/moderation/community-gifs")).items.some(x=>x.id===id));
 const memberBytes=async (who,suffix="")=>fetch(base+endpoint+"/"+id+suffix,{headers:{cookie:[...who.cookies].map(([k,v])=>k+"="+v).join("; ")}});
 assert.equal((await memberBytes(viewer,"?post="+post.id)).status,404);
 await call(moderator,"/api/moderation/community-gifs","POST",{id,action:"approve",confirm:true,note:""});
 assert.deepEqual((await call(viewer,endpoint,"POST",{q:""})).items,[],"not discoverable even after approval");
 assert.equal((await memberBytes(viewer)).status,404,"not available as reusable library asset");
 const delivered=await memberBytes(viewer,"?post="+post.id);assert.equal(delivered.status,200);
 const bytes=Buffer.from(await delivered.arrayBuffer());const meta=await sharp(bytes,{animated:true}).metadata();
 assert.equal(meta.pages,2);assert.equal(meta.format,"webp");assert.equal(meta.exif,undefined);assert.ok(bytes.length<=262144);
 const vctx=await browser.newContext({viewport:{width:390,height:780},isMobile:true,hasTouch:true,serviceWorkers:"block",reducedMotion:"no-preference"});
 await vctx.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await vctx.addCookies([{name:"nl_session",value:viewer.token,url:base}]);
 const vp=await vctx.newPage();await vp.goto(base+"/p/"+post.id);
 const gifBox=vp.locator('[aria-label="Community GIF"]');await gifBox.scrollIntoViewIfNeeded();const picture=gifBox.getByRole("img",{name:"GIF",exact:true});await picture.waitFor();
 const frames=new Set();for(let n=0;n<12&&frames.size<2;n++){frames.add(createHash("sha256").update(await picture.screenshot()).digest("hex"));await delay(137);}
 assert.ok(frames.size>=2,"real mobile browser shows animated pixels without pressing play");
 await vp.getByRole("button",{name:"Stop animation: GIF",exact:true}).click();await picture.waitFor({state:"detached"});
 await vp.emulateMedia({reducedMotion:"reduce"});await vp.reload();await delay(400);
 assert.equal(await picture.count(),0,"reduced motion does not auto-play");
 await vctx.close();
 // Legacy clients cannot accidentally flatten genuine GIFs on the static endpoint.
 const raw=new FormData();raw.set("file",new Blob([fixture],{type:"image/jpeg"}),"disguised.jpg");
 const r=await fetch(base+"/api/media",{method:"POST",body:raw,headers:{cookie:[...author.cookies].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin","x-csrf-token":decodeURIComponent(author.cookies.get("nl_csrf")??"")}});
 assert.equal(r.status,400);assert.match((await r.json()).error,/Add GIF/);
 // Ordinary photo entry remains intact; malformed declared GIF fails without falling back.
 await draft.click();await draft.fill("Ordinary still photo");
 await choose({name:"still.jpg",mimeType:"image/jpeg",buffer:jpeg});
 await composer.getByAltText("Photo preview").waitFor();
 const staticPosted=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/posts");await send.click();
 const sr=await staticPosted;assert.equal(sr.status(),201);assert.equal(photos,1);assert.equal(uploads,1);
 await draft.click();await draft.fill("Preserve draft on upload failure");
 await choose({name:"invalid.gif",mimeType:"image/gif",buffer:Buffer.from("GIF89a bad")});await rights.check();await send.click();
 await composer.getByRole("alert").filter({hasText:"Choose an animated GIF"}).waitFor();assert.equal(await draft.inputValue(),"Preserve draft on upload failure");assert.equal(uploads,2);assert.equal(photos,1);
 await composer.getByRole("button",{name:"Remove GIF",exact:true}).click();assert.equal(await draft.inputValue(),"Preserve draft on upload failure");
 assert.equal(external,0);
 console.log("PASS ordinary mobile media picker above former 25 asset member limit: mixed/oversize denied, MIME/extension spoof detected, explicit rights, private non-library review, post-only authorization, actual changing browser pixels, stop/reduced motion, legacy static path rejects GIF, ordinary JPEG posting, malformed rejection and retained draft; no external traffic.");
 }catch(e){console.error(log);throw e;}finally{await browser?.close();await stop();await rm(dir,{recursive:true,force:true});}
