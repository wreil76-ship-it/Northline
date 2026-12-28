// Isolated synthetic users and silent audio only. No external content, credentials or network services.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash } from "node:crypto";
import { mkdtemp,readdir,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn,execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { hashPassword } from "../src/lib/crypto.ts";
import {createDurableWorker,createWorkerAuthority} from "../media-worker/durable.mjs";
const dir=await mkdtemp(join(tmpdir(),"giver-podcast-worker-fixture-")),users={};
const pw=randomBytes(14).toString("base64url")+"A1",hash=await hashPassword(pw);
let db=new PGlite(join(dir,"db"));
try{
 await db.exec("create table schema_migrations(name text primary key)");
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations values($1)",[f]);}
 for(const key of ["owner","backup","mod","listener","blocked","muted","young","reporter"]){
  const id=randomUUID(),handle="pod"+key,token=randomBytes(32).toString("base64url");users[key]={id,handle,token,jar:new Map([["nl_session",token]])};
  await db.query("insert into users(id,handle,display_name,email,password_hash,role,age_band,age_declared_at) values($1,$2,$3,$4,$5,$6,$7,now())",[id,handle,"Synthetic "+key,handle+"@fixture.invalid",hash,key==="mod"?"moderator":"user",key==="young"?"ineligible":"adult"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
}finally{await db.close();}
const silentPath=join(dir,"silent.wav");
execFileSync("ffmpeg",["-nostdin","-v","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t","2","-c:a","pcm_s16le","-metadata","artist=SYNTHETIC_PRIVATE_MARKER","-metadata","comment=SYNTHETIC_PRIVATE_LOCATION",silentPath]);
const silent=await readFile(silentPath);
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:"podowner,podbackup",GIVER_PODCAST_UPLOAD_HANDLES:"podowner,podlistener",GIVER_PODCASTS_ENABLED:"1",GIVER_PODCAST_REMOTE_ENABLED:"1",GIVER_PODCAST_WORKER_TEST_LOOPBACK:"1",GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_MEDIA_REVIEW_ENABLED:"1"};
for(const key of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY","GIVER_PODCAST_INPUT_MIB","GIVER_PODCAST_MAX_SECONDS","GIVER_PODCAST_OUTPUT_MIB"])delete env[key];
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
const {owner,backup,mod,listener,blocked,muted,young,reporter}=users;
async function upload(who,id,bytes,status=201,rights=true){const r=await call(who,api+"/upload/"+id,"PUT",bytes,rights?{"x-giver-podcast-rights":"original-spoken-audio-authorized"}:{});assert.equal(r.status,status,await r.text());}
const requestKey=randomBytes(32),storageKey=randomBytes(32),callbackKey=randomBytes(32);
env.GIVER_PODCAST_WORKER_REQUEST_KEY=requestKey.toString("hex");env.GIVER_PODCAST_WORKER_CALLBACK_KEY=callbackKey.toString("hex");
const root=join(dir,"worker");
let worker;async function startWorker(){worker=await createDurableWorker({root,requestKey,storageKey,authority:createWorkerAuthority({url:base+"/api/internal/podcast-worker/admission",callbackKey,fixture:true}),fixture:true});env.GIVER_PODCAST_WORKER_URL=await worker.listen();}
const inspect=async fn=>{await stop();const db=new PGlite(join(dir,"db"));try{return await fn(db);}finally{await db.close();}};
try{
 await startWorker();await start();for(const who of Object.values(users))await json(who,"/api/me");
 const show=(await json(owner,api,"POST",{action:"create_show",title:"Synthetic hold",description:"Synthetic silence"},201)).id;
 const episode=(await json(owner,api,"POST",{action:"prepare_episode",showId:show,title:"Silent fixture",description:"",rightsConfirmed:true},201)).id;
 await upload(owner,episode,silent,202);
 let pending;
 for(let n=0;n<12;n++){await delay(1000);await json(owner,api,"POST",{action:"refresh_remote_jobs"});pending=(await json(owner,api+"?mine=1")).episodes[0].status;if(pending==="pending")break;}
 assert.equal(pending,"pending");
 await json(mod,review,"POST",{id:episode,action:"approve",confirmed:true});const played=await call(listener,audio(episode));assert.equal(played.status,200);assert.ok((await played.arrayBuffer()).byteLength>100);
 await json(reporter,"/api/reports","POST",{targetType:"podcast_episode",episodeId:episode,category:"child_safety",details:"MUST_NOT_COPY"},201);
 for(const who of [owner,backup,mod,listener,reporter])for(const mode of ["ordinary","own","review"])assert.equal((await call(who,audio(episode,mode))).status,404);
 const cases=(await json(backup,"/api/moderation?category=child_safety")).reports;assert.equal(cases.length,1);const child=cases[0].id;
 await json(reporter,"/api/account","DELETE",{password:pw,confirmed:true});const hold=await json(backup,"/api/admin/child-safety-holds?report="+child);assert.equal(hold.attachments.length,1);
 const future=new Date(Date.now()+86400000*3).toISOString().slice(0,10),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10),basis={confirmed:true,authority:"Synthetic fixture authority",rationale:"Synthetic selected recording",lawfulUntil:future,reviewOn:tomorrow};
 const held=await json(backup,"/api/admin/child-safety-holds","POST",{action:"create",mediaIds:[hold.attachments[0].id],reportId:child,...basis},201);
 await json(owner,"/api/account","DELETE",{password:pw,confirmed:true});
 const object=await inspect(async db=>{const row=(await db.query("select owner_id,safety_quarantined,podcast_remote_object_id,octet_length(bytes) as bytes from media where id=$1",[hold.attachments[0].id])).rows[0];assert.equal(row.owner_id,null);assert.equal(row.safety_quarantined,true);assert.equal(row.bytes,0);assert.ok(row.podcast_remote_object_id);const p=(await db.query("select * from podcast_remote_purges where object_id=$1",[row.podcast_remote_object_id])).rows;assert.equal(p.length,0);return row.podcast_remote_object_id;});
 assert.ok((await readdir(join(root,"objects"))).includes(object));await start();
 await worker.close();worker=null;
 const disposition=await call(backup,"/api/admin/child-safety-holds","POST",{action:"dispose",caseId:held.caseId,confirmed:true,authority:"Synthetic fixture authority",rationale:"Authorized synthetic disposition",earlyReleaseBasis:"Synthetic early release"});const result=await disposition.json();console.log("Disposition status",disposition.status,result.state,result.remoteMediaPurgePending);assert.equal(disposition.status,503);assert.equal(result.state,"purge_pending");
 await inspect(async db=>{const purge=(await db.query("select state,receipt from podcast_remote_purges where object_id=$1",[object])).rows[0];assert.equal(purge.state,"pending");assert.equal(purge.receipt,null);const row=(await db.query("select state from child_safety_holds where id=$1",[held.caseId])).rows[0];assert.equal(row.state,"purge_pending");assert.equal((await db.query("select count(*)::int as n from media where podcast_remote_object_id=$1",[object])).rows[0].n,0);});
 assert.ok((await readdir(join(root,"objects"))).includes(object));
 await startWorker();await start();await delay(31000);
 const retry=await call(backup,"/api/admin/child-safety-holds","POST",{action:"retryPurge",caseId:held.caseId,confirmed:true});const retryResult=await retry.json();console.log("Retry status",retry.status,retryResult.state);assert.equal(retry.status,200);assert.equal(retryResult.state,"released");
 await inspect(async db=>{const purge=(await db.query("select state,receipt from podcast_remote_purges where object_id=$1",[object])).rows[0];assert.equal(purge.state,"purged");assert.match(purge.receipt,/^[a-f0-9]{64}$/);assert.equal((await db.query("select state from child_safety_holds where id=$1",[held.caseId])).rows[0].state,"released");const disk=JSON.parse(await readFile(join(root,"jobs",object+".json"),"utf8"));assert.equal(disk.body.purgeReceipt,purge.receipt);});
 assert.ok(!(await readdir(join(root,"objects"))).includes(object));console.log("PASS remote child safety hold, account cascades, offline disposition pending and exact worker receipt before release");
}finally{await stop();await worker?.close();await rm(dir,{recursive:true,force:true});}
