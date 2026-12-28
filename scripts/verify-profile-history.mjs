// Isolated synthetic DB and actual local Next/Chromium entry points, no production accounts or provider traffic.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash } from "node:crypto";
import { mkdtemp,readdir,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { encodeScrollCursor,decodeScrollCursor } from "../src/lib/scroll-cursor.ts";
const browserRequire=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=browserRequire("playwright");
import sharp from "sharp";
const dir=await mkdtemp(join(tmpdir(),"giver-profile-history-fixture-"));
const db=new PGlite(join(dir,"db")),users={},textIds=[],mediaIds=[],replyIds=[],unreadable=[];
const baseTime=Math.floor((Date.now()-3600000)/1000);
function time(i){const sec=new Date((baseTime+Math.floor(i/4))*1000).toISOString().slice(0,19);return sec+"."+["123456","123456","123457","123459"][i%4]+"Z";}
async function post(owner,body,i,parent=null,media=null,hidden=false){
 const id=randomUUID();
 await db.query("insert into posts(id,author_id,body,province,created_at,reply_to_id,media_id,hidden) values($1,$2,$3,'Ontario, Canada',$4,$5,$6,$7)",[id,users[owner].id,body,time(i),parent,media,hidden]);
 return id;
}
let expectedPosts,expectedReplies,expectedMedia,pin,deleteId,newPin,blockableId;
try{
 await db.exec("create table schema_migrations (name text primary key)");
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations(name) values($1)",[f]);}
 for(const label of ["viewer","author","ancestor","private","blockable","other","owner"]){
    const handle="history"+label,id=randomUUID(),token=randomBytes(32).toString("base64url");
    users[label]={id,handle,token,cookies:new Map([["nl_session",token]])};
    await db.query("insert into users(id,handle,display_name,email,password_hash,province,visibility,role,age_band,age_declared_at,created_at) values($1,$2,$3,$4,'fixture-only','Ontario, Canada',$5,$6,'adult',now(),now()-interval '48 hours')",[id,handle,"Synthetic "+label,handle+"@fixture.invalid",label==="private"?"approved":"public",label==="owner"?"moderator":"user"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
 const bytes=await sharp({create:{width:32,height:32,channels:3,background:"#aabbcc"}}).webp().toBuffer(),media=randomUUID();
 await db.query("insert into media(id,owner_id,mime,bytes,width,height) values($1,$2,'image/webp',$3,32,32)",[media,users.author.id,bytes]);
 const root=await post("ancestor","Synthetic accessible root",0),privateRoot=await post("private","Synthetic inaccessible root",0),intermediate=await post("ancestor","Synthetic inaccessible nested parent",1,privateRoot);
 const hiddenRoot=await post("ancestor","Synthetic hidden root",2,null,null,true);
 const blockRoot=await post("blockable","Synthetic blockable root",0);
 for(let i=0;i<125;i++){mediaIds.push(await post("author","Synthetic photo "+i,i+10,null,media));textIds.push(await post("author","Synthetic profile post "+i,i+150));replyIds.push(await post("author","Synthetic visible reply "+i,i+10,root));}
 blockableId=await post("author","Synthetic reply to later blocked account",3,blockRoot);
 for(let i=0;i<47;i++)unreadable.push(await post("author","Synthetic invisible reply "+i,i+500,i%3===0?privateRoot:i%3===1?intermediate:hiddenRoot));
 for(let i=0;i<45;i++)await post("other","Synthetic unreachable reply "+i,i+500,privateRoot);
 pin=textIds[0];newPin=textIds[2];deleteId=textIds[1];
 await db.query("update users set pinned_post_id=$1 where id=$2",[pin,users.author.id]);
 const sort=async(ids)=> (await db.query("select id from posts where id=any($1::uuid[]) order by created_at desc,id desc",[ids])).rows.map(x=>x.id);
 expectedPosts=[pin,...(await sort([...textIds,...mediaIds])).filter(id=>id!==pin)];
 expectedReplies=await sort([...replyIds,blockableId]);expectedMedia=await sort(mediaIds);
}finally{await db.close();}
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const base="http://127.0.0.1:"+port,env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:users.owner.handle,GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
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
const pathWith=(path,cursor)=>path+(path.includes("?")?"&":"?")+"cursor="+encodeURIComponent(cursor);
async function collect(who,path,first){
  let pages=1,items=[...first.posts],next=first.nextCursor;
  while(next){assert.ok(pages++<10,"bounded test pages");const r=await call(who,pathWith(path,next));items.push(...r.posts);next=r.nextCursor;}
  return {items,pages};
}

try{
 await start();
 for(const label of Object.keys(users))await call(users[label],"/api/me");
 const viewer=users.viewer,author=users.author,path="/api/users/"+author.handle;
 const first=await call(viewer,path+"?tab=posts");
 assert.equal(first.posts.length,40);assert.equal(first.profile.pinnedPostId,pin);assert.deepEqual(first.posts.map(p=>p.id),expectedPosts.slice(0,40));assert.equal(typeof first.nextCursor,"string");assert.ok(!first.nextCursor.includes(pin));
 await call(users.other,pathWith(path+"?tab=posts",first.nextCursor),"GET",undefined,400);
 await call(viewer,pathWith(path+"?tab=replies",first.nextCursor),"GET",undefined,400);
 await call(viewer,pathWith("/api/users/"+users.other.handle+"?tab=posts",first.nextCursor),"GET",undefined,400);
 await call(viewer,pathWith(path+"?tab=posts","tampered"),"GET",undefined,400);
 const added=await call(author,"/api/posts","POST",{body:"Synthetic newer profile post"},201);
 await call(author,"/api/posts/"+newPin+"/pin","POST");
 await call(author,"/api/posts/"+deleteId,"DELETE",{});
 const all=await collect(viewer,path+"?tab=posts",first);
 assert.deepEqual(all.items.map(p=>p.id),expectedPosts.filter(id=>id!==deleteId));assert.equal(new Set(all.items.map(p=>p.id)).size,all.items.length);assert.ok(all.pages>=6);assert.ok(!all.items.some(p=>p.id===added.post.id));
 const refreshed=await call(viewer,path+"?tab=posts");assert.equal(refreshed.posts[0].id,newPin);assert.ok(refreshed.posts.some(p=>p.id===added.post.id));
 const rFirst=await call(viewer,path+"?tab=replies");assert.deepEqual(rFirst.posts.map(p=>p.id),expectedReplies.slice(0,40));
 await call(viewer,"/api/users/"+users.blockable.handle+"/relate","POST",{action:"block"});
 const replies=await collect(viewer,path+"?tab=replies",rFirst);
 assert.deepEqual(replies.items.map(p=>p.id),expectedReplies.filter(id=>id!==blockableId));assert.equal(replies.pages,4);assert.ok(!replies.items.some(p=>unreadable.includes(p.id)));
 const inaccessible=await call(viewer,"/api/users/"+users.other.handle+"?tab=replies");assert.deepEqual(inaccessible.posts,[]);assert.equal(inaccessible.nextCursor,null);
 const photos=await collect(viewer,path+"?tab=media",await call(viewer,path+"?tab=media"));
 assert.deepEqual(photos.items.map(p=>p.id),expectedMedia);assert.equal(photos.pages,4);
 await call(author,"/api/me","PATCH",{visibility:"approved"});
 const revoked=await call(viewer,pathWith(path+"?tab=posts",refreshed.nextCursor));assert.equal(revoked.profile.canView,false);assert.deepEqual(revoked.posts,[]);assert.equal(revoked.nextCursor,null);assert.equal(revoked.profile.postCount,null);
 await call(author,"/api/me","PATCH",{visibility:"public"});
 console.log("Profile API: pin first, stable changes across pages, 125 replies and 125 photos, exact ties, no unreadable ancestor lookahead, bound cursor, revoked profile.",{posts:all.items.length,replies:replies.items.length,photos:photos.items.length});
 browser=await chromium.launch({headless:true,args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
 const context=await browser.newContext({viewport:{width:820,height:720},serviceWorkers:"block"});
 await context.addCookies([{name:"nl_session",value:viewer.token,url:base}]);
 let injectInvalid=false;
 await context.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base)return r.abort();if(injectInvalid&&u.pathname===path&&u.searchParams.has("cursor")){injectInvalid=false;u.searchParams.set("cursor","tampered");return r.continue({url:u.toString()});}return r.continue();});
 const page=await context.newPage();
 await page.goto(base+"/u/"+author.handle);await page.getByRole("button",{name:"Load more posts",exact:true}).waitFor();
 assert.equal(await page.locator("article.post").count(),40);
 const button=page.getByRole("button",{name:"Load more posts",exact:true});await button.scrollIntoViewIfNeeded();
 const last=page.locator("article.post").nth(39),before=await last.boundingBox();
 injectInvalid=true;await button.click();await page.getByText("This feed page expired or no longer matches your view.",{exact:false}).waitFor();
 assert.equal(await page.locator("article.post").count(),40);
 await page.getByRole("button",{name:"Try loading more again",exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll("article.post").length===80);
 const after=await last.boundingBox();assert.ok(before&&after&&Math.abs(before.y-after.y)<=12,"profile Load more preserves anchor "+JSON.stringify({before,after}));
 await page.getByRole("button",{name:"Replies",exact:true}).click();await page.getByRole("button",{name:"Load more posts",exact:true}).waitFor();assert.equal(await page.locator("article.post").count(),40);
 await page.getByRole("button",{name:"Load more posts",exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll("article.post").length===80);
 await context.close();console.log("Profile Chromium: exact route, retry preserves cards, append preserves anchor, tabs reset independently.");
} catch(e){console.error(log.slice(-20000));throw e;}finally{await browser?.close();await stop();await rm(dir,{recursive:true,force:true});}
