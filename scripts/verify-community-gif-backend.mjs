// Isolated synthetic DB and actual local Next/Chromium entry points, no production accounts or provider traffic.
import assert from "node:assert/strict";
import { hashPassword } from "../src/lib/crypto.ts";
const fixturePassword = randomBytes(12).toString("base64url")+"A1";
const fixtureHash = await hashPassword(fixturePassword);
import { PGlite } from "@electric-sql/pglite";
import sharp from "sharp";
import { randomUUID,randomBytes,createHash } from "node:crypto";
import { mkdtemp,readdir,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

const dir=await mkdtemp(join(tmpdir(),"giver-community-gif-fixture-"));
const db=new PGlite(join(dir,"db")),users={};
try {
 await db.exec("create table schema_migrations (name text primary key)");
 const widened="131_community_gif_limits.sql",memes="134_community_memes.sql";
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")&&x!==widened&&x!==memes).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations(name) values($1)",[f]);}
 for(const label of ["owner","moderator","author","viewer","blocker","private","largeowner","maxowner","caprequester","quotaone","quotatwo","quotathree","quotafour","quotafive","quotasix"]){
   const handle="gif"+label,id=randomUUID(),token=randomBytes(32).toString("base64url");
   users[label]={id,handle,token,cookies:new Map([["nl_session",token]])};
   await db.query("insert into users(id,handle,display_name,email,password_hash,province,visibility,role,age_band,age_declared_at,created_at) values($1,$2,$3,$4,$7,'Ontario, Canada',$5,$6,'adult',now(),now()-interval '48 hours')",[id,handle,"Synthetic "+label,handle+"@fixture.invalid",label==="private"?"approved":"public",["owner","moderator"].includes(label)?"moderator":"user",fixtureHash]);
   await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
 // Seed one legacy row under the original media and frame constraints.
 const legacyId=randomUUID(),legacyPayload=await sharp(gif(),{animated:true}).webp({quality:65,loop:0,delay:[100,100]}).toBuffer();
 const legacyHash=createHash("sha256").update(legacyPayload).digest("hex");
 await db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,review_status,community_gif) values($1,$2,'image/webp',$3,1,1,true,'pending',true)",[legacyId,users.private.id,legacyPayload]);
 await db.query("insert into community_gifs(media_id,sha256,frames,duration_ms) values($1,$2,2,200)",[legacyId,legacyHash]);
 await db.exec(await readFile(join("migrations",widened),"utf8"));
 await db.query("insert into schema_migrations(name) values($1)",[widened]);
 await db.exec(await readFile(join("migrations",memes),"utf8"));
 await db.query("insert into schema_migrations(name) values($1)",[memes]);
 const [preserved]=(await db.query("select m.bytes,g.sha256,g.frames,g.duration_ms,g.listed,m.review_status,g.kind,m.community_kind from media m join community_gifs g on g.media_id=m.id where m.id=$1",[legacyId])).rows;
 assert.deepEqual(Buffer.from(preserved.bytes),legacyPayload);assert.equal(preserved.sha256,legacyHash);assert.equal(preserved.frames,2);assert.equal(preserved.duration_ms,200);assert.equal(preserved.listed,false);assert.equal(preserved.review_status,"pending");assert.equal(preserved.kind,"gif");assert.equal(preserved.community_kind,"gif");
 await db.query("delete from media where id=$1",[legacyId]); // synthetic fixture only
} finally {await db.close();}
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const base="http://127.0.0.1:"+port,env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:users.owner.handle,GIVER_ADULT_ELIGIBILITY:"1",GIVER_COMMUNITY_GIFS_ENABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const k of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[k];
let app,log="";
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
function gif(delay=10,frames=2,delays=null){
 const p=[Buffer.from("GIF89a"),Buffer.from([1,0,1,0,0x80,0,0,0,0,0,255,255,255])];
 for(let i=0;i<frames;i++){const ctl=Buffer.from([0x21,0xf9,4,0,0,0,0,0]);ctl.writeUInt16LE(delays?delays[i]:delay,4);p.push(ctl,Buffer.from([0x2c,0,0,0,0,1,0,1,0,0,2,2,i%2?0x4c:0x44,1,0]));}
 p.push(Buffer.from([0x3b]));return Buffer.concat(p);
}
function padded(g,n){
 let remain=n-g.length-3;const parts=[Buffer.from([0x21,0xfe])];
 while(remain>0){let len=Math.min(255,remain-1);if(remain-(len+1)===1)len--;assert.ok(len>0);parts.push(Buffer.from([len]),Buffer.alloc(len,0x58));remain-=len+1;}
 parts.push(Buffer.from([0]));
 const out=Buffer.concat([g.subarray(0,19),...parts,g.subarray(19)]);assert.equal(out.length,n);return out;
}
async function detailed(){
 const width=320,height=320,frames=48,raw=Buffer.alloc(width*height*frames*3);
 for(let k=0;k<frames;k++)for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const p=((k*height+y)*width+x)*3,v=((Math.floor((x+k*2)/32)*71+Math.floor((y+k)/32)*117+k*3)&255);
   raw[p]=v;raw[p+1]=v^0xab;raw[p+2]=v^0x55;
 }
 return sharp(raw,{raw:{width,height:height*frames,channels:3,pageHeight:height}})
   .gif({colours:64,effort:1,dither:0,delay:Array(frames).fill(120),loop:0,keepDuplicateFrames:true}).toBuffer();
}
const endpoint="/api/community-gifs";
async function upload(user,{listed=true,credit=true,rights=true,delay=10,title="Happy dance",expect=201,input=gif(delay)}={}){
 const f=new FormData();f.set("file",new Blob([input],{type:"image/gif"}),"synthetic.gif");f.set("contribute",String(listed));f.set("credit",String(credit));f.set("rights",String(rights));f.set("title",title);f.set("tags",'["happy","dance"]');
 const jar=user.cookies;const r=await fetch(base+endpoint,{method:"POST",body:f,headers:{cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin","x-csrf-token":decodeURIComponent(jar.get("nl_csrf")??"")}});
 const result=await r.json();assert.equal(r.status,expect,JSON.stringify(result));return result;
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
 const {owner,moderator,author,viewer,blocker,private:priv}=users;
 assert.equal((await upload(priv,{expect:403})).error.length>0,true);
 const first=(await upload(author)).id;
 await upload(author,{expect:409});
 assert.deepEqual((await search(viewer)).items,[]);
 await bytes(null,first,"",401);await bytes(viewer,first,"",404);await bytes(author,first,"",200);await bytes(author,first,"?browse=1",404);await bytes(author,first,"?browse=1&still=1",404);await bytes(author,first,"",404,"GET",true);
 await bytes(viewer,first,"?review=1",403);await bytes(moderator,first,"?review=1");
 assert.equal((await call(moderator,"/api/moderation/community-gifs")).items.length,1);
 await review(moderator,first);assert.equal((await search(viewer,"dance")).items[0].id,first);
 assert.equal((await search(viewer,"happy",author.handle)).items[0].uploadedBy,author.handle);
 await bytes(viewer,first);await bytes(viewer,first,"",200,"HEAD");
 const moving=await bytes(viewer,first,"?browse=1"),still=await bytes(viewer,first,"?browse=1&still=1");
 assert.ok((await sharp(moving,{animated:true}).metadata()).pages>1);
 assert.equal((await sharp(still,{animated:true}).metadata()).pages??1,1);
 await bytes(viewer,first,"?browse=1&still=1",200,"HEAD");
 await bytes(viewer,first,"?still=1",404);await bytes(moderator,first,"?browse=1&review=1",404);
 await call(blocker,"/api/users/"+author.handle+"/relate","POST",{action:"block"});
 assert.deepEqual((await search(blocker)).items,[]);await bytes(blocker,first,"",404);await bytes(blocker,first,"?browse=1&still=1",404);
 await call(viewer,"/api/users/"+author.handle+"/relate","POST",{action:"mute"});
 assert.deepEqual((await search(viewer)).items,[]);await bytes(viewer,first,"",404);await bytes(viewer,first,"?browse=1",404);
 await call(viewer,"/api/users/"+author.handle+"/relate","POST",{action:"unmute"});
 await call(viewer,"/api/posts","POST",{body:"Synthetic illegal cross-attachment",mediaId:first},400);
 await call(viewer,"/api/reports","POST",{targetType:"community_gif",gifId:first,category:"spam"},201);
 const normal=(await call(moderator,"/api/moderation?category=spam")).reports[0];assert.equal(normal.community_gif_id,first);
 await bytes(moderator,first,"?report="+normal.id);
 await call(viewer,"/api/reports","POST",{targetType:"community_gif",gifId:first,category:"child_safety",details:"Synthetic marker not retained"},201);
 assert.deepEqual((await search(viewer)).items,[]);
 for(const who of [owner,moderator,author,viewer]){await bytes(who,first,"",404);await bytes(who,first,"",404,"HEAD");await bytes(who,first,"?browse=1&still=1",404);}
 await bytes(moderator,first,"?report="+normal.id,404);
 assert.deepEqual((await call(moderator,"/api/moderation?category=spam")).reports,[]);
 assert.deepEqual((await call(moderator,"/api/moderation?category=child_safety")).reports,[]);
 const child=(await call(owner,"/api/moderation?category=child_safety")).reports[0];
 assert.equal(child.community_gif_id,null);assert.equal(child.details,"");assert.equal(child.target_handle,null);
 const candidate=await call(owner,"/api/admin/child-safety-holds?report="+child.id);assert.deepEqual(candidate.attachments.map(x=>x.id),[first]);assert.ok(!JSON.stringify(candidate).includes("Happy dance"));
 const now=Date.now(),decision={action:"create",reportId:child.id,mediaIds:[first],authority:"Synthetic authority",rationale:"Synthetic selected animation",lawfulUntil:new Date(now+3*86400000).toISOString().slice(0,10),reviewOn:new Date(now+86400000).toISOString().slice(0,10),confirmed:true};
 const held=await call(owner,"/api/admin/child-safety-holds","POST",decision,201);
 await bytes(owner,first,"?review=1",404);await bytes(author,first,"",404,"GET",true);
 const second=(await upload(author,{delay:12,credit:false})).id;await review(moderator,second);assert.equal((await search(viewer)).items[0].uploadedBy,null);
 await call(author,"/api/me","PATCH",{visibility:"approved"});assert.deepEqual((await search(viewer)).items,[]);await bytes(viewer,second,"",404);await bytes(author,second,"?browse=1&still=1",404);
 await call(author,"/api/me","PATCH",{visibility:"public"});assert.deepEqual((await search(viewer)).items,[]);await bytes(viewer,second,"",404);
 await call(author,"/api/account","DELETE",{password:fixturePassword,confirmed:true});await bytes(owner,second,"",404);
 await bytes(owner,first,"",404);
 const disposed=await call(owner,"/api/admin/child-safety-holds","POST",{action:"dispose",caseId:held.caseId,authority:"Synthetic authority",rationale:"Synthetic lawful decision",earlyReleaseBasis:"Synthetic permission",confirmed:true});
 assert.equal(disposed.state,"released");
 await bytes(owner,first,"",404);
 const unlisted=(await upload(priv,{listed:false,credit:true,delay:11})).id;await review(moderator,unlisted,"approve",404);await bytes(moderator,unlisted,"?review=1",404);
 assert.deepEqual((await search(viewer)).items,[]);await bytes(viewer,unlisted,"",404);await bytes(priv,unlisted);await bytes(priv,unlisted,"?browse=1",404);
 await call(priv,endpoint+"/"+unlisted,"DELETE");await bytes(priv,unlisted,"",404);
 // Exercise actual API/storage at both the expanded output bound and the exact input/frame/time boundary.
 const source=await detailed(),large=(await upload(users.largeowner,{input:source,title:"Synthetic detailed"})).id;
 const largePayload=await bytes(users.largeowner,large);assert.ok(largePayload.length>131072&&largePayload.length<=262144);
 await bytes(viewer,large,"",404);await review(moderator,large);assert.deepEqual(await bytes(viewer,large),largePayload);const largeStill=await bytes(viewer,large,"?browse=1&still=1");const firstFrame=await sharp(largeStill,{animated:true}).metadata();assert.equal(firstFrame.pages??1,1);assert.ok(firstFrame.width<=320&&firstFrame.height<=320);
 const maximum=padded(gif(10,64,Array.from({length:64},(_,i)=>i%2?13:12)),4*1024*1024);
 const maxId=(await upload(users.maxowner,{input:maximum,listed:false,credit:false})).id;
 const maxPayload=await bytes(users.maxowner,maxId),meta=await sharp(maxPayload,{animated:true}).metadata();
 assert.equal(meta.pages,64);assert.equal(meta.delay.reduce((a,b)=>a+b,0),8000);
 await upload(users.maxowner,{input:Buffer.concat([maximum,Buffer.from([0])]),listed:false,expect:400});
 await stop();const enlargedDb=new PGlite(join(dir,"db"));
 try{
   const [row]=(await enlargedDb.query("select frames,duration_ms from community_gifs where media_id=$1",[maxId])).rows;
   assert.equal(row.frames,64);assert.equal(row.duration_ms,8000);
   const [usage]=(await enlargedDb.query("select count(*)::int as n,coalesce(sum(octet_length(bytes)),0)::int as bytes from media where community_gif")).rows;
   // Fill with valid normalized payloads just below the existing independent 25 MiB ceiling.
   const count=Math.floor((25*1024*1024-usage.bytes)/largePayload.length);
   assert.ok(count>0&&usage.n+count<200);
   const seed=[users.quotaone,users.quotatwo,users.quotathree,users.quotafour,users.quotafive,users.quotasix];
   for(let i=0;i<count;i++){
     const x=randomUUID(),account=seed[Math.floor(i/25)];assert.ok(account);
     await enlargedDb.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,review_status,community_gif) values($1,$2,'image/webp',$3,320,320,true,'pending',true)",[x,account.id,largePayload]);
     await enlargedDb.query("insert into community_gifs(media_id,sha256,frames,duration_ms) values($1,$2,48,5760)",[x,randomBytes(32).toString("hex")]);
   }
   const [after]=(await enlargedDb.query("select count(*)::int as n,coalesce(sum(octet_length(bytes)),0)::int as bytes from media where community_gif")).rows;
   assert.ok(after.n<200&&after.bytes<=25*1024*1024&&after.bytes+largePayload.length>25*1024*1024);
 }finally{await enlargedDb.close();}
 await start();for(const user of [users.caprequester])await call(user,"/api/me");
 await upload(users.caprequester,{input:source,title:"Synthetic quota denial",expect:507});
 console.log("Forward migration preserved legacy bytes/metadata. Exact 4 MiB / 64 frames / eight seconds and processed output >128 KiB passed actual upload/review/read; oversize input and independent 25 MiB byte ceiling rejected.");
 console.log("Approved public browse: animated and first-frame bytes, head, denied owner pending/private, block/mute, hold and withdrawn. Existing byte quota unchanged.");
 console.log("Community GIF backend: synthetic upload, deliberate listing, review, duplicate, private/block/mute, no generic media bypass, report and metadata-only hold, account deletion, disposition and private cleanup passed.");
}catch(e){console.error(log.slice(-15000));throw e;}finally{await stop();await rm(dir,{recursive:true,force:true});}
