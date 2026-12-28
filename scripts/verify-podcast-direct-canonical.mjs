// Synthetic canonical API scope proof: fixture metadata/bytes and disposable keys only. No external content, real credentials or network services.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash,createHmac } from "node:crypto";
import { mkdtemp,readdir,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { hashPassword } from "../src/lib/crypto.ts";

const dir=await mkdtemp(join(tmpdir(),"giver-podcast-worker-fixture-")),users={};
const hash=await hashPassword(randomBytes(14).toString("base64url")+"A1");
let db=new PGlite(join(dir,"db"));
try{
 await db.exec("create table schema_migrations(name text primary key)");
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations values($1)",[f]);}
 for(const key of ["owner","backup","mod","listener","blocked","muted","young","reporter"]){
  const id=randomUUID(),handle="pod"+key,token=randomBytes(32).toString("base64url");users[key]={id,handle,token,jar:new Map([["nl_session",token]])};
  await db.query("insert into users(id,handle,display_name,email,password_hash,role,age_band,age_declared_at) values($1,$2,$3,$4,$5,$6,$7,now())",[id,handle,"Synthetic "+key,handle+"@fixture.invalid",hash,key==="mod"?"moderator":"user",key==="young"?"ineligible":"adult"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
 const show=randomUUID(),episode=randomUUID(),media=randomUUID(),object=randomUUID(),legacy=randomUUID(),legacyMedia=randomUUID();
 Object.assign(users,{fixture:{show,episode,media,object,legacy,legacyMedia}});
 await db.query("insert into podcast_shows(id,owner_id,title,description) values($1,$2,'Synthetic show','')",[show,users.owner.id]);
 await db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,review_status,podcast_audio,podcast_remote_object_id,podcast_remote_length,podcast_remote_sha256) values($1,$2,'audio/mpeg',$3,1,1,true,'pending',true,$4,$5,$6)",[media,users.owner.id,new Uint8Array(),object,2*1048576+17,"a".repeat(64)]);
 await db.query("insert into podcast_episodes(id,show_id,title,description,media_id,duration_ms) values($1,$2,'Synthetic remote','',$3,1000)",[episode,show,media]);
 await db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,review_status,podcast_audio) values($1,$2,'audio/mpeg',$3,1,1,true,'approved',true)",[legacyMedia,users.owner.id,new Uint8Array([73,68,51,0,0,0])]);
 await db.query("insert into podcast_episodes(id,show_id,title,description,media_id,duration_ms) values($1,$2,'Synthetic old','',$3,1000)",[legacy,show,legacyMedia]);
}finally{await db.close();}
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:"podowner,podbackup",GIVER_PODCAST_UPLOAD_HANDLES:"podowner,podlistener",GIVER_PODCASTS_ENABLED:"1",GIVER_PODCAST_REMOTE_ENABLED:"1",GIVER_PODCAST_WORKER_TEST_LOOPBACK:"1",GIVER_PODCAST_DIRECT_ENABLED:"0",GIVER_PODCAST_DIRECT_ORIGIN:"https://listen.giver.test:9443",GIVER_PODCAST_WORKER_URL:"http://127.0.0.1:9",GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_MEDIA_REVIEW_ENABLED:"1"};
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
const {owner,backup,mod,listener,blocked,muted,young,reporter,fixture}=users;

const callbackKey=randomBytes(32);env.GIVER_PODCAST_WORKER_REQUEST_KEY=randomBytes(32).toString("hex");env.GIVER_PODCAST_WORKER_CALLBACK_KEY=callbackKey.toString("hex");
const direct=api+"/direct",callbackPath="/api/internal/podcast-worker/admission",MiB=1048576,length=2*MiB+17;
const key=randomBytes(32).toString("hex"),wrongKey=randomBytes(32).toString("hex");
async function admission(scope,expected,nonce=randomBytes(16).toString("hex"),key=callbackKey){const text=JSON.stringify(scope),time=String(Date.now()),digest=createHash("sha256").update(text).digest("hex"),sig=createHmac("sha256",key).update(JSON.stringify(["POST",callbackPath,time,nonce,digest])).digest("hex");const r=await fetch(base+callbackPath,{method:"POST",headers:{"content-type":"application/json","x-giver-worker-time":time,"x-giver-worker-nonce":nonce,"x-giver-worker-auth":sig},body:text});const data=await r.json();assert.deepEqual(data,expected,scope.op+" "+r.status);return data;}
const denied={allowed:false},allowed={allowed:true};
async function create(who=listener,episodeId=fixture.episode,expected=201){return json(who,direct,"POST",{action:"create",episodeId,mode:"ordinary"},expected);}
async function inspect(fn){await stop();const d=new PGlite(join(dir,"db"));try{return await fn(d);}finally{await d.close();}}
try{
 await start();for(const who of [owner,backup,mod,listener,blocked,muted,young,reporter])await json(who,"/api/me");
 await create(listener,fixture.episode,404);let directory=await json(listener,api+"?showId="+fixture.show);assert.equal(directory.episodes[0].directAvailable,false);
 await stop();env.GIVER_PODCAST_DIRECT_ENABLED="1";await start();
 await create(listener,fixture.episode,404);await create(listener,fixture.legacy,404);
 await json(mod,review,"POST",{id:fixture.episode,action:"approve",confirmed:true});
 directory=await json(listener,api+"?showId="+fixture.show);assert.equal(directory.episodes.find(e=>e.id===fixture.episode).directAvailable,true);assert.equal(directory.episodes.find(e=>e.id===fixture.legacy).directAvailable,false);assert.ok(!JSON.stringify(directory).includes(fixture.object));
 await json(young,direct,"POST",{action:"create",episodeId:fixture.episode,mode:"ordinary"},403);
 await json(mod,direct,"POST",{action:"create",episodeId:fixture.episode,mode:"review"},400);
 assert.equal((await call(listener,direct,"POST",{action:"create",episodeId:fixture.episode,mode:"ordinary"},{"x-csrf-token":"wrong"})).status,403);
 const g=await create();assert.deepEqual(Object.keys(g).sort(),["bootstrapToken","mediaOrigin","playId"]);assert.equal(g.mediaOrigin,env.GIVER_PODCAST_DIRECT_ORIGIN);assert.ok(!JSON.stringify(g).includes(fixture.object));const id=g.playId,boot={op:"direct-bootstrap",id,capability:g.bootstrapToken,cookieHash:key};
 await admission({...boot,capability:wrongKey},denied);await admission(boot,denied,randomBytes(16).toString("hex"),randomBytes(32));const n=randomBytes(16).toString("hex");await admission(boot,allowed,n);await admission(boot,denied,n);await admission(boot,denied);
 await json(blocked,direct,"POST",{action:"renew",playId:id},404);await json(listener,direct,"POST",{action:"renew",playId:id});
 let requestId=randomUUID(),open={op:"direct-open",id,capability:key,requestId,method:"GET",range:null};
 await admission({...open,capability:wrongKey},denied);await admission({...open,range:"bytes=0-1,2-3"},denied);await admission(open,{allowed:true,objectId:fixture.object,length,start:0,end:length-1,count:length,status:200});await admission(open,denied);
 const chunk={op:"direct-range",id,capability:key,requestId,objectId:fixture.object,start:0,end:MiB-1};
 await admission({...chunk,start:1},denied);await admission({...chunk,objectId:randomUUID()},denied);await admission(chunk,allowed);await admission(chunk,allowed);await admission(chunk,denied);
 const later={...chunk,start:MiB,end:2*MiB-1};await admission(later,allowed);
 await json(listener,"/api/users/"+owner.handle+"/relate","POST",{action:"block"});await admission(later,denied);
 await json(listener,"/api/users/"+owner.handle+"/relate","POST",{action:"unblock"});await admission(later,allowed);
 const last={...chunk,start:2*MiB,end:length-1};await admission(last,allowed);await admission(last,allowed);await admission(last,denied);
 requestId=randomUUID();const head={...open,requestId,method:"HEAD",range:null};await admission({...head,range:"bytes=0-1"},denied);await admission(head,{allowed:true,objectId:fixture.object,length,start:null,end:null,count:0,status:200});
 const headCheck={op:"direct-head",id,capability:key,requestId,objectId:fixture.object};await admission(headCheck,allowed);await admission(headCheck,allowed);await admission(headCheck,denied);
 requestId=randomUUID();await admission({...open,requestId,range:"bytes=-2"},{allowed:true,objectId:fixture.object,length,start:length-2,end:length-1,count:2,status:206});
 const suffix={...chunk,requestId,start:length-2,end:length-1};await admission(suffix,allowed);await admission(suffix,allowed);
 await json(listener,direct,"POST",{action:"revoke",playId:id});await admission({...open,requestId:randomUUID()},denied);await json(listener,direct,"POST",{action:"revoke",playId:id});
 const second=await create();await admission({op:"direct-bootstrap",id:second.playId,capability:second.bootstrapToken,cookieHash:key},allowed);
 await inspect(async d=>{const result=(await d.query("select bytes::text from podcast_bandwidth_month")).rows[0];assert.equal(Number(result.bytes),length+2);await d.query("update podcast_direct_grants set expires_at=now()+interval '1 second' where play_id=$1",[second.playId]);});
 await delay(1200);await start();await admission({...open,id:second.playId,requestId:randomUUID()},denied);await json(listener,direct,"POST",{action:"renew",playId:second.playId},404);
 const third=await create();await admission({op:"direct-bootstrap",id:third.playId,capability:third.bootstrapToken,cookieHash:key},allowed);
 const thirdOpen={...open,id:third.playId,requestId:randomUUID(),range:"bytes=0-1"};await admission(thirdOpen,{allowed:true,objectId:fixture.object,length,start:0,end:1,count:2,status:206});
 const thirdChunk={...chunk,id:third.playId,requestId:thirdOpen.requestId,start:0,end:1};await admission(thirdChunk,allowed);
 await json(reporter,"/api/reports","POST",{targetType:"podcast_episode",episodeId:fixture.episode,category:"child_safety",details:"MUST_NOT_COPY"},201);await admission(thirdChunk,denied);await json(listener,direct,"POST",{action:"renew",playId:third.playId},404);await create(listener,fixture.episode,404);
 await inspect(async d=>{await d.query("update podcast_direct_grants set expires_at=now()+interval '1 second' where play_id=$1",[third.playId]);});
 await delay(1200);env.GIVER_PODCAST_DIRECT_ENABLED="0";await start();await admission({...open,id:third.playId,requestId:randomUUID()},denied);
 assert.equal((await call(listener,audio(fixture.legacy))).status,200);await json(listener,api+"?showId="+fixture.show);
 await inspect(async d=>{assert.equal((await d.query("select count(*)::int as n from podcast_direct_grants where expires_at<=now()")).rows[0].n,0);assert.equal((await d.query("select count(*)::int as n from podcast_direct_requests")).rows[0].n,0);});
 console.log("PASS canonical direct API opt-in, adult and ordinary only, strict signed bootstrap/open/range/head, replay, exact budgets, active authorization/block/hold rechecks, renewal/revoke/expiry, no internal browser object ID and legacy proxy unaffected");
}finally{await stop();await rm(dir,{recursive:true,force:true});}
