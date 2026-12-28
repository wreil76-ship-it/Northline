// Isolated synthetic DB and actual local Next/Chromium entry points, no production accounts or provider traffic.
import assert from "node:assert/strict";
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
 for(const label of ["owner","moderator","author","viewer","blocker","private"]){
   const handle="gif"+label,id=randomUUID(),token=randomBytes(32).toString("base64url");
   users[label]={id,handle,token,cookies:new Map([["nl_session",token]])};
   await db.query("insert into users(id,handle,display_name,email,password_hash,province,visibility,role,age_band,age_declared_at,created_at) values($1,$2,$3,$4,'fixture-only','Ontario, Canada',$5,$6,'adult',now(),now()-interval '48 hours')",[id,handle,"Synthetic "+label,handle+"@fixture.invalid",label==="private"?"approved":"public",["owner","moderator"].includes(label)?"moderator":"user"]);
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
 const result=await r.json();assert.equal(r.status,expect,JSON.stringify(result));return result;
}
async function bytes(user,id,suffix="",status=200,method="GET",legacy=false){
 const headers=user?{cookie:[...user.cookies].map(([k,v])=>k+"="+v).join("; ")}:{};
 const r=await fetch(base+(legacy?"/api/media":endpoint)+"/"+id+suffix,{headers,method});
 assert.equal(r.status,status,"byte authorization");
 assert.match(r.headers.get("cache-control")??"",/no-store/);
 if(status===200){assert.equal(r.headers.get("content-type"),"image/webp");if(method==="GET"){const body=Buffer.from(await r.arrayBuffer());assert.ok(body.length>0&&body.length<=131072);if(r.headers.has("content-length"))assert.equal(Number(r.headers.get("content-length")),body.length);assert.equal(body.subarray(0,4).toString(),"RIFF");return body;}else assert.equal((await r.arrayBuffer()).byteLength,0);}
}
const search=(user,q="",uploader=null)=>call(user,endpoint,"POST",{q,uploader});
const review=(user,id,action="approve",expected=200)=>call(user,"/api/moderation/community-gifs","POST",{id,action,confirm:true,note:action==="reject"?"Synthetic moderation reason":""},expected);

try{
 await start();for(const user of Object.values(users))await call(user,"/api/me");
 const {owner,moderator,author,viewer,blocker,private:priv}=users;
 browser=await chromium.launch({headless:true,args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
 const ctx=await browser.newContext({viewport:{width:390,height:780},serviceWorkers:"block"});
 let external=0,plays=0;
 await ctx.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==base){external++;return r.abort();}if(/^\/api\/community-gifs\/[0-9a-f-]+$/.test(u.pathname)&&r.request().method()==="GET")plays++;return r.continue();});
 await ctx.addCookies([{name:"nl_session",value:author.token,url:base}]);
 const page=await ctx.newPage();await page.goto(base);await page.getByRole("button",{name:"GIF",exact:true}).first().click();
 const dialog=page.getByRole("dialog",{name:"GIF picker"});await dialog.getByRole("heading",{name:"Giv’er community GIFs"}).waitFor();
 assert.equal(external,0);assert.equal(plays,0);assert.equal(await dialog.getByAltText("Powered by GIPHY").count(),0);
 await dialog.getByRole("button",{name:"GIPHY",exact:true}).click();await dialog.getByAltText("Powered by GIPHY").waitFor();await dialog.getByRole("button",{name:"Back to Giv’er community GIFs"}).click();await dialog.getByRole("heading",{name:"Giv’er community GIFs"}).waitFor();
 await dialog.getByText("Upload your own GIF",{exact:true}).click();
 await dialog.getByLabel("Choose GIF").setInputFiles({name:"synthetic.gif",mimeType:"image/gif",buffer:gif(12)});
 await dialog.getByLabel("I made this GIF",{exact:false}).check();await dialog.getByLabel("Contribute to the searchable Giv’er",{exact:false}).check();
 await dialog.getByLabel("Title",{exact:true}).fill("Happy dance");await dialog.getByLabel("Tags (up to five words",{exact:false}).fill("happy,dance");
 await dialog.getByLabel("Show “Uploaded by”",{exact:false}).check();
 await dialog.getByRole("button",{name:"Upload and attach"}).click();await page.getByText("Awaiting review. Other members cannot see this GIF yet.").waitFor();
 assert.equal(plays,0,"draft does not automatically load animation");
 await page.getByRole("button",{name:"Full Send",exact:true}).first().click();
 await page.waitForFunction(()=>document.querySelectorAll("article.post").length>0);
 const owned=(await call(author,endpoint)).items[0],id=owned.id;
 assert.deepEqual((await search(viewer)).items,[]);
 await review(moderator,id);assert.equal((await search(viewer,"dance")).items[0].uploadedBy,author.handle);
 const source=(await call(author,"/api/users/"+author.handle)).posts[0];assert.equal(source.communityGif.id,id);
 const reused=(await call(viewer,"/api/posts","POST",{body:"Synthetic reuse",communityGifId:id},201)).post;assert.equal(reused.communityGif.id,id);
 const quote=(await call(viewer,"/api/posts","POST",{body:"Synthetic quote",communityGifId:id,quoteOfId:source.id},201)).post;assert.equal(quote.communityGif.id,id);assert.equal(quote.quote.communityGif.id,id);
 const reply=(await call(viewer,"/api/posts","POST",{body:"Synthetic reply",communityGifId:id,replyToId:source.id},201)).post;assert.equal(reply.communityGif.id,id);
 await call(blocker,"/api/users/"+author.handle+"/relate","POST",{action:"block"});
 const blockedThread=await call(blocker,"/api/posts/"+reused.id);assert.equal(blockedThread.post.communityGif,null);await bytes(blocker,id,"",404);
 await ctx.clearCookies();await ctx.addCookies([{name:"nl_session",value:viewer.token,url:base}]);await page.goto(base);
 await page.getByRole("button",{name:"GIF",exact:true}).first().click();await dialog.getByRole("heading",{name:"Giv’er community GIFs"}).waitFor();
 await dialog.getByRole("textbox",{name:"Search community GIFs"}).fill("dance");await dialog.getByRole("button",{name:"Search",exact:true}).click();
 await dialog.getByRole("button",{name:"Attach Happy dance",exact:true}).waitFor();assert.equal(plays,0,"search does not fetch animation");
 await dialog.getByRole("button",{name:"Preview Happy dance",exact:true}).click();await dialog.locator("img").waitFor();
 assert.ok(plays>=1,"explicit preview fetches animation");
 await dialog.getByRole("button",{name:"Attach Happy dance",exact:true}).click();await page.getByRole("button",{name:"Play GIF: Happy dance",exact:true}).first().waitFor();
 await page.getByRole("textbox",{name:"Write a post"}).fill("Synthetic web reuse");
 await page.getByRole("button",{name:"Full Send",exact:true}).first().click();
 await page.locator("article.post").filter({hasText:"Synthetic web reuse"}).waitFor();
 const browserPost=(await call(viewer,"/api/users/"+viewer.handle)).posts.find(p=>p.body==="Synthetic web reuse");assert.equal(browserPost.communityGif.id,id);
 assert.equal(external,0,"community library did not contact provider");
 await page.goto(base+"/community-gifs?uploader="+author.handle);await page.getByText("GIFs uploaded by @"+author.handle,{exact:false}).waitFor();
 await page.getByText("Happy dance",{exact:true}).first().waitFor();
 // Withdraw public listing: other posts stay but no GIF IDs, no byte access.
 await call(author,endpoint+"/"+id+"?unlist=1","DELETE");
 assert.deepEqual((await search(viewer)).items,[]);
 const after=(await call(viewer,"/api/posts/"+reused.id)).post;assert.equal(after.communityGif??null,null);
 const ownAfter=(await call(author,"/api/posts/"+source.id)).post;assert.equal(ownAfter.communityGif.id,id);assert.equal(ownAfter.communityGif.uploadedBy,null);
 await bytes(viewer,id,"",404);await bytes(viewer,id,"?post="+source.id);
 // Private owner upload: no review/byte or public search until attached.
 await upload(priv,{listed:false,credit:false,rights:false,delay:15,expect:400});
 const ownPrivate=(await upload(priv,{listed:false,credit:false,delay:15})).id;
 await review(moderator,ownPrivate,"approve",404);await bytes(moderator,ownPrivate,"?review=1",404);
 const privatePost=(await call(priv,"/api/posts","POST",{communityGifId:ownPrivate},201)).post;assert.equal(privatePost.communityGif.status,"pending");
 await review(moderator,ownPrivate);await bytes(viewer,ownPrivate,"?post="+privatePost.id,404);
 assert.deepEqual((await search(viewer)).items,[]);
 await call(viewer,"/api/users/"+priv.handle+"/relate","POST",{action:"follow"});await call(priv,"/api/users/"+viewer.handle+"/relate","POST",{action:"approve"});
 await bytes(viewer,ownPrivate,"?post="+privatePost.id);assert.equal((await call(viewer,"/api/posts/"+privatePost.id)).post.communityGif.id,ownPrivate);
 await call(viewer,"/api/posts","POST",{body:"Synthetic unauthorized private asset reuse",communityGifId:ownPrivate},400);
 await call(viewer,"/api/reports","POST",{targetType:"community_gif",gifId:ownPrivate,postId:privatePost.id,category:"child_safety"},201);
 await bytes(viewer,ownPrivate,"?post="+privatePost.id,404);await bytes(priv,ownPrivate,"",404);assert.equal((await call(viewer,"/api/posts/"+privatePost.id)).post.communityGif,null);
 await ctx.close();
 // Reopen only the disposable fixture, fill quotas with original normalized fixture bytes (no real data).
 const payload=await bytes(author,id);await stop();const check=new PGlite(join(dir,"db"));
 let pendingQuota;
 try{
   for(let i=0;i<10;i++){const x=randomUUID();await check.query("insert into media(id,owner_id,mime,bytes,width,height,review_status,community_gif) values($1,$2,'image/webp',$3,1,1,'pending',true)",[x,blocker.id,payload]);await check.query("insert into community_gifs(media_id,sha256,frames,duration_ms) values($1,$2,2,240)",[x,randomBytes(32).toString("hex")]);}
 }finally{await check.close();}
 await start();await upload(blocker,{delay:23,expect:409});await stop();const full=new PGlite(join(dir,"db"));
 try{
   const [{n}]=(await full.query("select count(*)::int as n from media where community_gif")).rows;
   for(let i=n;i<200;i++){const x=randomUUID();await full.query("insert into media(id,owner_id,mime,bytes,width,height,review_status,community_gif) values($1,$2,'image/webp',$3,1,1,'pending',true)",[x,author.id,payload]);await full.query("insert into community_gifs(media_id,sha256,frames,duration_ms,listed,title) values($1,$2,2,240,$3,$4)",[x,randomBytes(32).toString("hex"),i===n,i===n?"Synthetic pending":""]);if(i===n)pendingQuota=x;}
   await full.query("insert into rate_events(bucket,created_at) select 'community-gif-global-daily',now() from generate_series(1,500)");
 }finally{await full.close();}
 await start();await upload(viewer,{delay:24,expect:507});await bytes(author,id,"",429);await bytes(author,id,"",200,"HEAD");await bytes(moderator,pendingQuota,"?review=1",200);
 console.log("Actual Chromium community GIF composer: explicit rights/listing/tag/upload, no external providers or autoplay request, search/preview/attach, uploader gallery, standalone reuse. API quote/reply, block, unlist source remains private-to-post, private draft review, approved follower, unauthorized reuse and child report fail closed. Exact member/global storage capacity and daily public playback cap deny further requests; separate staff review reserve still works.");
}catch(e){console.error(log.slice(-18000));throw e;}finally{await browser?.close();await stop();await rm(dir,{recursive:true,force:true});}
