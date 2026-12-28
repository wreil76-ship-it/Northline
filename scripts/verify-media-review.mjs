import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { hashPassword } from "../src/lib/crypto.ts";
const temp=await mkdtemp(join(tmpdir(),"giver-media-review-"));
const dbpath=join(temp,"db");
await mkdir(dbpath);
const db=new PGlite(dbpath);
const pw="Local-media-review-1A!";
await db.exec("create table schema_migrations (name text primary key)");
for(const file of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){
  await db.exec(await readFile("migrations/"+file,"utf8"));
  await db.query("insert into schema_migrations(name) values($1)",[file]);
}
const hashed=await hashPassword(pw);
await db.query("insert into users(handle,display_name,email,password_hash) values('reviewowner','QA Owner','reviewowner@example.test',$1)",[hashed]);
await db.close();
const server=createServer();
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const port=server.address().port;
await new Promise(resolve=>server.close(resolve));
const base="http://127.0.0.1:"+port;
let child;
async function stop(){
  if(!child)return;
  if(child.exitCode===null && child.signalCode===null){
    child.kill();await new Promise(resolve=>child.once("exit",resolve));
  }
  child=null;
}
async function start(enabled,adult=false){
  const env={...process.env,DATA_DIR:temp,ADMIN_HANDLES:"reviewowner",
    GIVER_MEDIA_REVIEW_ENABLED:enabled?"1":"0",GIVER_ADULT_ELIGIBILITY:adult?"1":"0",GIPHY_WEB_KEY:"synthetic-fixture",GIVER_APNS_ENABLED:"0"};
  for(const key of ["DATABASE_URL","CURSOR_APP_ID","FLY_APP_NAME","TRUST_PROXY"])delete env[key];
  child=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:["ignore","ignore","inherit"]});
  for(let i=0;i<100;i++){try{if((await fetch(base+"/api/health")).ok)return;}catch{}await delay(300);}
  throw new Error("Test server failed to start");
}
function jar(){return new Map();}
async function req(j,path,method="GET",body,headers={}){
  const h=new Headers({origin:base,"sec-fetch-site":"same-origin",cookie:[...j].map(([k,v])=>k+"="+v).join("; "),...headers});
  if(method!=="GET"&&method!=="HEAD")h.set("x-csrf-token",decodeURIComponent(j.get("nl_csrf")??""));
  if(body&&typeof body==="string")h.set("content-type","application/json");
  const res=await fetch(base+path,{method,body,headers:h});
  for(const cookie of res.headers.getSetCookie()){const pair=cookie.split(";")[0],eq=pair.indexOf("=");j.set(pair.slice(0,eq),pair.slice(eq+1));}
  return res;
}
async function json(j,path,method="GET",obj,expected=200){
  const res=await req(j,path,method,obj===undefined?undefined:JSON.stringify(obj));
  const raw=await res.text();assert.equal(res.status,expected,path+" "+raw);
  return JSON.parse(raw);
}
async function signup(handle){
  const j=jar();await json(j,"/api/auth/signup","POST",{handle,displayName:handle,email:handle+"@example.test",password:pw});return j;
}
const image=join(temp,"fixture.jpg"),video=join(temp,"fixture.mp4");
const ff=(...args)=>execFileSync("ffmpeg",["-nostdin","-v","error","-y",...args]);
ff("-f","lavfi","-i","color=c=blue:size=24x24","-frames:v","1","-threads","1",image);
ff("-f","lavfi","-i","color=c=red:size=100x70:rate=5","-t","1","-c:v","libx264","-threads","1",video);
async function upload(j,avatar=false){
  const form=new FormData();form.set("file",new Blob([await readFile(image)],{type:"image/jpeg"}),"fixture.jpg");
  const r=await req(j,avatar?"/api/me/avatar":"/api/media","POST",form);assert.equal(r.status,201);
  const data=await r.json();return avatar?data.avatarId:data.id;
}
const media=id=>"/api/media/"+id;
const queue="/api/moderation/media";
const post=async(j,body)=>(await json(j,"/api/posts","POST",body,201)).post;
const decide=(j,id,action,expected=200)=>json(j,queue+"/"+id,"POST",{action,confirm:true,note:"Synthetic review reason."},expected);
try{
  await start(false);
  const owner=jar();await json(owner,"/api/auth/login","POST",{login:"reviewowner",password:pw});
  const alice=await signup("reviewalice"),bob=await signup("reviewbob"),mod=await signup("reviewmod");
  await json(owner,"/api/admin/moderator","POST",{handle:"reviewmod",role:"moderator"});
  const legacy=await upload(alice);const oldPost=await post(alice,{body:"Legacy photo review fixture",mediaId:legacy});
  assert.equal((await req(bob,media(legacy))).status,200);
  const preflight=await json(owner,queue);assert.equal(preflight.enabled,false);assert.equal(preflight.summary.legacy,1);assert.equal(preflight.summary.pending,1);assert.deepEqual(preflight.items,[]);assert.ok(!JSON.stringify(preflight).includes(legacy));assert.equal((await req(bob,queue)).status,403);
  assert.equal((await req(owner,media(legacy)+"?review=1")).status,404);
  await stop();await start(true);
  assert.equal((await req(bob,media(legacy))).status,404);
  assert.equal((await req(alice,media(legacy))).status,200);
  assert.equal((await json(bob,"/api/posts/"+oldPost.id)).post.mediaId,null);
  const draft=await upload(alice);
  assert.equal((await req(mod,media(draft)+"?review=1")).status,404);
  assert.equal((await req(alice,media(draft))).status,200);
  const photo=await upload(alice);
  const p=await post(alice,{body:"Held photo fixture",mediaId:photo});
  assert.equal(p.mediaId,photo);assert.equal(p.mediaReviewStatus,"pending");
  const clip=await req(alice,"/api/videos","POST",await readFile(video));assert.equal(clip.status,201);
  const vid=(await clip.json()).id;
  const reply=await post(alice,{body:"Held video reply fixture",mediaId:vid,replyToId:p.id});
  const quote=await post(bob,{body:"A quote of pending photo",quoteOfId:p.id});
  assert.equal(quote.quote.mediaId,null);
  assert.equal(quote.quote.mediaReviewStatus,"pending");
  const held=(await json(bob,"/api/posts/"+p.id)).post;
  assert.equal(held.mediaId,null);assert.equal(held.mediaReviewStatus,"pending");
  assert.equal((await json(bob,"/api/posts/"+reply.id)).post.mediaId,null);
  assert.equal((await json(bob,"/api/feed")).posts.find(x=>x.id===p.id).mediaId,null);
  assert.equal((await json(bob,"/api/users/reviewalice")).posts.find(x=>x.id===p.id).mediaId,null);
  assert.equal((await json(bob,"/api/search?q=Held%20photo")).posts.find(x=>x.id===p.id).mediaId,null);
  assert.equal((await req(bob,media(photo))).status,404);
  assert.equal((await req(bob,media(vid),"HEAD")).status,404);
  assert.equal((await req(bob,media(vid),"GET",undefined,{range:"bytes=0-1"})).status,404);
  assert.equal((await req(bob,media(photo)+"?review=1")).status,404);
  assert.equal((await req(bob,queue)).status,403);
  assert.equal((await req(jar(),media(photo)+"?review=1")).status,401);
  await json(bob,"/api/reports","POST",{targetType:"post",postId:reply.id,category:"graphic_violence",details:"Synthetic evidence access test."},201);
  const report=(await json(mod,"/api/moderation")).reports.find(r=>r.post_id===reply.id);
  assert.ok(report?.id);
  assert.equal((await req(mod,media(vid)+"?report="+report.id,"GET",undefined,{range:"bytes=0-1"})).status,206);
  assert.equal((await req(bob,media(vid)+"?report="+report.id)).status,404);
  assert.equal((await req(mod,media(photo)+"?report="+report.id)).status,404);
  const a=await upload(alice,true);
  assert.equal((await req(alice,"/api/avatars/reviewalice")).status,200);
  assert.equal((await req(bob,"/api/avatars/reviewalice")).status,404);
  assert.equal((await req(mod,media(a)+"?review=1")).status,200);
  assert.equal((await req(mod,media(vid)+"?review=1","GET",undefined,{range:"bytes=0-1"})).status,206);
  const q=await json(mod,queue);
  assert.ok(q.items.some(x=>x.id===photo));assert.ok(q.items.some(x=>x.id===vid));assert.ok(q.items.some(x=>x.id===a&&x.avatar));
  assert.ok(!q.items.some(x=>x.id===draft));
  const own=await upload(mod);await post(mod,{body:"Own staff fixture",mediaId:own});
  await decide(mod,own,"approve",403);
  await decide(owner,own,"approve");
  await decide(bob,photo,"approve",403);
  const race=await Promise.all([req(mod,queue+"/"+photo,"POST",JSON.stringify({action:"approve",confirm:true})),req(owner,queue+"/"+photo,"POST",JSON.stringify({action:"approve",confirm:true}))]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal((await req(bob,media(photo))).status,200);
  assert.equal((await json(bob,"/api/posts/"+quote.id)).post.quote.mediaId,photo);
  await decide(mod,vid,"reject");
  assert.equal((await req(bob,media(vid))).status,404);
  assert.equal((await req(alice,media(vid))).status,200);
  await decide(mod,a,"approve");
  assert.equal((await req(bob,"/api/avatars/reviewalice")).status,200);
  await json(alice,"/api/me","PATCH",{visibility:"approved"});
  assert.equal((await req(bob,media(photo))).status,404);
  await json(alice,"/api/me","PATCH",{visibility:"public"});
  await json(alice,"/api/users/reviewbob/relate","POST",{action:"block"});
  assert.equal((await req(bob,media(photo))).status,404);
  await json(alice,"/api/users/reviewbob/relate","POST",{action:"unblock"});
  const gif=await post(alice,{body:"Ordinary GIF link",giphyId:"abc123"});
  assert.equal(gif.giphyId,"abc123");assert.equal(gif.mediaReviewStatus,undefined);
  const link=await post(alice,{body:"Ordinary link https://example.test/clip"});
  assert.equal(link.mediaReviewStatus,undefined);
  const gone=await upload(alice);const gonePost=await post(alice,{body:"Remove while pending",mediaId:gone});
  await json(alice,"/api/posts/"+gonePost.id,"DELETE");
  assert.ok(!(await json(mod,queue)).items.some(x=>x.id===gone));
  await decide(mod,gone,"approve",404);
  const pendingPublic=await upload(alice);
  await post(alice,{body:"Pending during rollback fixture",mediaId:pendingPublic});
  await stop();await start(false);
  assert.equal((await req(bob,media(pendingPublic))).status,404,"Explicitly held media stays held after disabling flag");
  assert.equal((await req(alice,media(pendingPublic))).status,200);
  assert.equal((await req(bob,media(vid))).status,404,"Rejected media stays held after disabling flag");
  assert.equal((await req(bob,media(draft))).status,404);
  await json(alice,"/api/account","DELETE",{password:pw,confirmed:true});
  assert.equal((await req(mod,media(photo))).status,404);
  // Both flags enabled: no ordinary or explicit queue preview for age-restricted owners.
  const minor=await signup("reviewlegacyminor");
  const minorMedia=await upload(minor);await post(minor,{body:"Legacy undeclared held image",mediaId:minorMedia});
  await stop();await start(true,true);
  await json(owner,"/api/age/declaration","POST",{eligibility:"adult"});
  await json(mod,"/api/age/declaration","POST",{eligibility:"adult"});
  await json(bob,"/api/age/declaration","POST",{eligibility:"adult"});
  assert.equal((await req(minor,media(minorMedia))).status,403);
  assert.equal((await req(bob,media(minorMedia))).status,404);
  assert.equal((await req(mod,media(minorMedia)+"?review=1")).status,404);
  assert.ok(!(await json(mod,queue)).items.some(x=>x.id===minorMedia));
  const before=(await json(mod,queue)).summary.pending;
  await json(minor,"/api/age/declaration","POST",{eligibility:"ineligible"});
  assert.equal((await req(minor,media(minorMedia))).status,403);
  assert.equal((await req(mod,media(minorMedia)+"?review=1")).status,404);
  assert.equal((await json(mod,queue)).summary.pending,before);
  const adultPhoto=await upload(bob);const adultPost=await post(bob,{body:"Adult held image",mediaId:adultPhoto});
  assert.ok((await json(mod,queue)).items.some(x=>x.id===adultPhoto));
  assert.equal((await req(owner,media(adultPhoto))).status,404);
  await decide(mod,adultPhoto,"approve");
  assert.equal((await req(owner,media(adultPhoto))).status,200);
  assert.equal((await req(minor,media(adultPhoto))).status,403);
  // Four photos: all attachments must be owned images, and each is separately reviewed.
  const photos=[];
  for(let i=0;i<4;i++)photos.push(await upload(bob));
  await json(bob,"/api/posts","POST",{body:"Too many",photoIds:[...photos,adultPhoto]},400);
  await json(bob,"/api/posts","POST",{body:"Duplicate",photoIds:[photos[0],photos[0]]},400);
  await json(owner,"/api/posts","POST",{body:"Not mine",photoIds:[photos[1]]},400);
  await json(bob,"/api/posts","POST",{body:"Mixed",photoIds:photos,mediaId:adultPhoto},400);
  assert.equal((await req(owner,media(photos[3]))).status,404);
  const gallery=await post(bob,{body:"Four photo gallery",photoIds:photos});
  assert.deepEqual(gallery.photoIds,photos);
  assert.equal(gallery.mediaId,photos[0]);
  const hiddenGallery=(await json(owner,"/api/posts/"+gallery.id)).post;
  assert.deepEqual(hiddenGallery.photoIds,[]);
  assert.equal(hiddenGallery.mediaId,null);
  const queueItems=(await json(mod,queue)).items;
  for(const id of photos){assert.ok(queueItems.some(x=>x.id===id));assert.equal((await req(owner,media(id))).status,404);assert.equal((await req(mod,media(id)+"?review=1")).status,200);}
  await decide(mod,photos[2],"approve");
  assert.deepEqual((await json(owner,"/api/posts/"+gallery.id)).post.photoIds,[photos[2]]);
  assert.equal((await req(owner,media(photos[2]))).status,200);
  assert.equal((await req(owner,media(photos[3]))).status,404);
  for(const id of [photos[0],photos[1],photos[3]])await decide(mod,id,"approve");
  assert.deepEqual((await json(owner,"/api/posts/"+gallery.id)).post.photoIds,photos);
  const quotedGallery=await post(owner,{body:"Quoted gallery",quoteOfId:gallery.id});
  assert.deepEqual(quotedGallery.quote.photoIds,photos);
  await json(bob,"/api/me","PATCH",{visibility:"approved"});
  assert.equal((await req(owner,media(photos[3]))).status,404);
  assert.equal((await json(owner,"/api/posts/"+quotedGallery.id)).post.quote.photoIds,undefined);
  await json(bob,"/api/me","PATCH",{visibility:"public"});
  await json(bob,"/api/posts/"+gallery.id,"DELETE");
  assert.equal((await req(owner,media(photos[3]))).status,404);
  assert.equal((await json(owner,"/api/posts/"+quotedGallery.id)).post.quote.photoIds,undefined);
  console.log("Passed four-photo limits, order, review, quote, ownership, privacy and deletion.");
  console.log("Passed flag off/on, aggregate-only preflight, legacy and new image/video holding, queue rights, report/quote/reply/feed/search/profile serialization, approval race, avatar, private/blocked, deletion, GIF/link regression, and both age/media gates jointly.");

}finally{await stop();await rm(temp,{recursive:true,force:true});}
