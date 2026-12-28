// Isolated synthetic users and silent audio only. No external content, credentials or network services.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash,createHmac } from "node:crypto";
import { mkdtemp,readdir,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn,execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { hashPassword } from "../src/lib/crypto.ts";

const dir=await mkdtemp(join(tmpdir(),"giver-podcast-worker-fixture-")),users={};
const pw=randomBytes(14).toString("base64url")+"A1",hash=await hashPassword(pw);
let db=new PGlite(join(dir,"db"));
try{
 await db.exec("create table schema_migrations(name text primary key)");
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations values($1)",[f]);}
 for(const key of ["owner","backup","mod","creator","second","private","suspended","young","listener"]){
  const id=randomUUID(),handle="pod"+key,token=randomBytes(32).toString("base64url");users[key]={id,handle,token,jar:new Map([["nl_session",token]])};
  await db.query("insert into users(id,handle,display_name,email,password_hash,role,age_band,age_declared_at) values($1,$2,$3,$4,$5,$6,$7,now())",[id,handle,"Synthetic "+key,handle+"@fixture.invalid",hash,key==="mod"?"moderator":"user",key==="young"?"ineligible":"adult"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
  if(key==="private")await db.query("update users set visibility='approved' where id=$1",[id]);
  if(key==="suspended")await db.query("update users set suspended=true where id=$1",[id]);
 }
}finally{await db.close();}
const silentPath=join(dir,"silent.wav");
execFileSync("ffmpeg",["-nostdin","-v","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t","2","-c:a","pcm_s16le","-metadata","artist=SYNTHETIC_PRIVATE_MARKER","-metadata","comment=SYNTHETIC_PRIVATE_LOCATION",silentPath]);
const silent=await readFile(silentPath);
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:"podowner,podbackup",GIVER_PODCAST_UPLOAD_HANDLES:"podowner,podcreator",GIVER_PODCASTS_ENABLED:"1",GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_MEDIA_REVIEW_ENABLED:"1"};
for(const key of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY","GIVER_PODCAST_INPUT_MIB","GIVER_PODCAST_MAX_SECONDS","GIVER_PODCAST_OUTPUT_MIB"])delete env[key];
for(const key of Object.keys(env))if(/^GIVER_PODCAST_(REMOTE|WORKER|DIRECT)/.test(key))delete env[key];
let app,log="";const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function start(){app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);for(let n=0;n<100;n++){try{if((await fetch(base+"/api/health")).ok)return;}catch{}await delay(200);}throw Error("Synthetic server not ready: "+log.slice(-1000));}
async function stop(){if(app?.exitCode===null){app.kill("SIGTERM");await new Promise(r=>app.once("exit",r));}}
async function call(who,path,method="GET",payload,extra={}){
 const jar=who?.jar??new Map(),headers=new Headers({cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin",...extra});
 if(method!=="GET"&&method!=="HEAD"&&!headers.has("x-csrf-token"))headers.set("x-csrf-token",decodeURIComponent(jar.get("nl_csrf")??""));
 let body;if(payload!==undefined){if(Buffer.isBuffer(payload)){body=payload;headers.set("content-type","application/octet-stream");}else{headers.set("content-type","application/json");body=JSON.stringify(payload);}}
 const r=await fetch(base+path,{method,headers,body});for(const c of r.headers.getSetCookie()){const part=c.split(";")[0],i=part.indexOf("=");jar.set(part.slice(0,i),part.slice(i+1));}return r;
}
async function json(who,path,method="GET",body,expected=200){const r=await call(who,path,method,body),data=await r.json();assert.equal(r.status,expected,method+" "+path+" "+JSON.stringify(data).slice(0,300));return data;}
const api="/api/podcasts",review=api+"/review", audio=(id,mode="ordinary",r=null)=>api+"/audio/"+id+"?mode="+mode+(r?"&report="+r:"");
const {owner,backup,mod,listener,creator,second,young}=users;
async function upload(who,id,bytes,status=201,rights=true){const r=await call(who,api+"/upload/"+id,"PUT",bytes,rights?{"x-giver-podcast-rights":"original-spoken-audio-authorized"}:{});assert.equal(r.status,status,await r.text());}

const slot="/api/admin/podcast-creators",callbackPath="/api/internal/podcast-worker/admission",key=randomBytes(32),callbackKey=randomBytes(32);
async function approve(who,handle,expected=201){return json(who,slot,"POST",{action:"approve",handle,confirmed:true},expected);}
async function revoke(who,accountId,expected=200){return json(who,slot,"POST",{action:"revoke",accountId,confirmed:true},expected);}
async function inspect(fn){await stop();const d=new PGlite(join(dir,"db"));try{return await fn(d);}finally{await d.close();}}
async function callback(op,id,capability,extras={},expected=false){const scope={op,id,capability,...extras},body=JSON.stringify(scope),time=String(Date.now()),nonce=randomBytes(16).toString("hex"),digest=createHash("sha256").update(body).digest("hex"),sig=createHmac("sha256",callbackKey).update(JSON.stringify(["POST",callbackPath,time,nonce,digest])).digest("hex");const r=await fetch(base+callbackPath,{method:"POST",headers:{"content-type":"application/json","x-giver-worker-time":time,"x-giver-worker-nonce":nonce,"x-giver-worker-auth":sig},body});assert.deepEqual(await r.json(),{allowed:expected},op+" "+r.status);}
async function seedJob(who,episode,state="reserved"){const id=randomUUID(),capability=randomBytes(32).toString("hex");await inspect(async d=>{const session=(await d.query("select id from sessions where user_id=$1",[who.id])).rows[0].id;
 await d.query("insert into podcast_worker_jobs(object_id,episode_id,user_id,session_id,state,capability_hash,input_length,expires_at) values($1,$2,$3,$4,$5,$6,$7,now()+interval '30 minutes')",[id,episode,who.id,session,state,createHash("sha256").update(capability).digest("hex"),silent.length]);});await start();return {id,capability};}
try{
 await start();for(const who of [owner,backup,mod,listener,creator,second,young,users.private])await json(who,"/api/me");
 assert.deepEqual(await json(owner,slot),{creator:null});await json(mod,slot,"GET",undefined,403);await json(listener,slot,"GET",undefined,403);await json(null,slot,"GET",undefined,401);
 assert.equal((await json(owner,api+"?mine=1")).canUpload,true);assert.equal((await json(backup,api+"?mine=1")).canUpload,false);assert.equal((await json(creator,api+"?mine=1")).canUpload,false);
 assert.equal((await call(owner,slot,"POST",{action:"approve",handle:creator.handle,confirmed:true},{"x-csrf-token":"wrong"})).status,403);
 await json(owner,slot,"POST",{action:"approve",handle:creator.handle},400);
 await json(owner,slot,"POST",{action:"approve",handle:"podKreator",confirmed:true},400);
 for(const u of [owner,mod,users.private,users.suspended,young])await approve(backup,u.handle,404);await approve(backup,"podmissing",404);
 const competing=await Promise.all([call(owner,slot,"POST",{action:"approve",handle:creator.handle,confirmed:true}),call(backup,slot,"POST",{action:"approve",handle:second.handle,confirmed:true})]);
 assert.deepEqual(competing.map(r=>r.status).sort(),[201,409]);const winner=competing[0].status===201?creator:second,loser=winner===creator?second:creator;
 const selected=await competing.find(r=>r.status===201).json();assert.deepEqual(selected,{creator:{accountId:winner.id,handle:winner.handle,status:"approved"}});assert.deepEqual(await json(owner,slot),selected);
 assert.equal((await json(winner,api+"?mine=1")).canUpload,true);assert.equal((await json(loser,api+"?mine=1")).canUpload,false);assert.equal((await json(winner,"/api/me")).user.role,"user");
 await json(winner,slot,"GET",undefined,403);await approve(owner,winner.handle,200);await approve(owner,loser.handle,409);
 const show=(await json(winner,api,"POST",{action:"create_show",title:"Synthetic approved creator",description:"Fixture"},201)).id;
 const episode=(await json(winner,api,"POST",{action:"prepare_episode",showId:show,title:"Silent original",description:"Fixture",rightsConfirmed:true},201)).id;
 await upload(winner,episode,silent);await json(winner,review,"POST",{id:episode,action:"approve",confirmed:true},403);await json(mod,review,"POST",{id:episode,action:"approve",confirmed:true});
 assert.equal((await call(listener,audio(episode))).status,200);
 // Identity follows immutable ID, never the handle that is later reassigned.
 const previous=winner.handle;await inspect(async d=>{await d.query("update users set handle='podrenamed' where id=$1",[winner.id]);await d.query("update users set handle=$2 where id=$1",[loser.id,previous]);});winner.handle="podrenamed";loser.handle=previous;await start();
 assert.deepEqual(await json(owner,slot),{creator:{accountId:winner.id,handle:winner.handle,status:"approved"}});assert.equal((await json(winner,api+"?mine=1")).canUpload,true);assert.equal((await json(loser,api+"?mine=1")).canUpload,false);
 await revoke(owner,loser.id,409);
 const oldGeneration=await inspect(async d=>(await d.query("select enrollment_id from podcast_creator_slot")).rows[0].enrollment_id);await start();
 assert.deepEqual(await revoke(owner,winner.id),{creator:null,cancelledJobs:0,remoteMediaPurgePending:false});assert.equal((await json(winner,api+"?mine=1")).canUpload,false);assert.equal((await call(listener,audio(episode))).status,200);
 await json(winner,api,"POST",{action:"prepare_episode",showId:show,title:"Not allowed",description:"",rightsConfirmed:true},400);
 await json(winner,api,"POST",{action:"list_show",id:show,listed:false});assert.equal((await call(listener,audio(episode))).status,404);await json(winner,api,"POST",{action:"list_show",id:show,listed:true},403);
 await approve(owner,winner.handle);const generation=await inspect(async d=>(await d.query("select enrollment_id from podcast_creator_slot")).rows[0].enrollment_id);assert.notEqual(generation,oldGeneration);await start();await json(winner,api,"POST",{action:"list_show",id:show,listed:true});assert.equal((await call(listener,audio(episode))).status,200);
 // A current privacy or role change denies creation without granting any moderator
 // privileges; enrollment remains the exact identity for explicit owner revoke.
 await json(winner,"/api/me","PATCH",{visibility:"approved"});assert.equal((await json(winner,api+"?mine=1")).canUpload,false);assert.equal((await json(owner,slot)).creator.status,"ineligible");
 await json(winner,"/api/me","PATCH",{visibility:"public"});await json(winner,api,"POST",{action:"list_show",id:show,listed:true});
 await inspect(async d=>{await d.query("update users set role='moderator' where id=$1",[winner.id]);});await start();assert.equal((await json(winner,api+"?mine=1")).canUpload,false);assert.equal((await json(owner,slot)).creator.status,"ineligible");
 await inspect(async d=>{await d.query("update users set role='user' where id=$1",[winner.id]);});env.GIVER_PODCAST_REMOTE_ENABLED="1";env.GIVER_PODCAST_WORKER_TEST_LOOPBACK="1";env.GIVER_PODCAST_WORKER_URL="http://127.0.0.1:9";env.GIVER_PODCAST_WORKER_REQUEST_KEY=key.toString("hex");env.GIVER_PODCAST_WORKER_CALLBACK_KEY=callbackKey.toString("hex");await start();
 const draft=(await json(winner,api,"POST",{action:"prepare_episode",showId:show,title:"Unattached remote fixture",description:"",rightsConfirmed:true},201)).id;
 const job=await seedJob(winner,draft);
 await callback("upload",job.id,job.capability,{length:silent.length},true);await callback("upload-complete",job.id,job.capability,{length:silent.length},true);await callback("process",job.id,job.capability,{},true);
 const revoked=await revoke(backup,winner.id);assert.deepEqual(revoked,{creator:null,cancelledJobs:1,remoteMediaPurgePending:true});
 await callback("commit",job.id,job.capability,{length:200,durationMs:1000,sha256:"a".repeat(64)},false);await callback("status",job.id,job.capability,{},false);
 await inspect(async d=>{assert.equal((await d.query("select state from podcast_worker_jobs where object_id=$1",[job.id])).rows[0].state,"failed");assert.equal((await d.query("select state from podcast_remote_purges where object_id=$1",[job.id])).rows[0].state,"pending");assert.equal((await d.query("select media_id from podcast_episodes where id=$1",[draft])).rows[0].media_id,null);assert.ok((await d.query("select media_id from podcast_episodes where id=$1",[episode])).rows[0].media_id);});await start();
 assert.equal((await call(listener,audio(episode))).status,200);await json(winner,api,"POST",{action:"remove_episode",id:draft,confirmed:true});
 // Reconciliation uses the current enrollment itself, not only the old owner env.
 await approve(backup,winner.handle);const draft2=(await json(winner,api,"POST",{action:"prepare_episode",showId:show,title:"Current eligibility fixture",description:"",rightsConfirmed:true},201)).id;const job2=await seedJob(winner,draft2,"queued");
 await json(winner,"/api/me","PATCH",{visibility:"approved"});await callback("process",job2.id,job2.capability,{},false);
 const retry=await json(backup,"/api/admin/podcast-readiness","POST",{action:"retry_remote_purges",confirmed:true});assert.ok(retry.pending>=1);
 await inspect(async d=>{assert.equal((await d.query("select state from podcast_worker_jobs where object_id=$1",[job2.id])).rows[0].state,"failed");assert.equal((await d.query("select state from podcast_remote_purges where object_id=$1",[job2.id])).rows[0].state,"pending");});await start();
 await json(winner,"/api/account","DELETE",{password:pw,confirmed:true});assert.deepEqual(await json(backup,slot),{creator:null});await approve(backup,loser.handle);assert.equal((await json(loser,api+"?mine=1")).canUpload,true);
 console.log("PASS one exact ordinary creator, owner-only CSRF, singleton concurrent approval, immutable handle reassignment, generation revoke/reapprove, legacy upload/moderation, retained approved recording, current role/privacy, in-flight remote revoke/outbox and reconciliation, account-delete slot release");
}finally{await stop();await rm(dir,{recursive:true,force:true});}
