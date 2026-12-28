// Isolated synthetic users and silent audio only. No external content, credentials or network services.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash,createHmac } from "node:crypto";
import { mkdtemp,readdir,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn,execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { createDurableWorker,createWorkerAuthority,durableHeaders } from "../media-worker/durable.mjs";
import { hashPassword } from "../src/lib/crypto.ts";
const browserDriver=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=browserDriver("playwright");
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
const silentPath=join(dir,"silent.mp3");
execFileSync("ffmpeg",["-nostdin","-v","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t","3600","-c:a","libmp3lame","-b:a","48k","-metadata","artist=SYNTHETIC_PRIVATE_MARKER",silentPath]);
const silent=await readFile(silentPath);
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:"podowner,podbackup",GIVER_PODCAST_UPLOAD_HANDLES:"podowner,podlistener",GIVER_PODCASTS_ENABLED:"1",GIVER_PODCAST_REMOTE_ENABLED:"1",GIVER_PODCAST_WORKER_TEST_LOOPBACK:"1",GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_MEDIA_REVIEW_ENABLED:"1"};
for(const key of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY","GIVER_PODCAST_INPUT_MIB","GIVER_PODCAST_MAX_SECONDS","GIVER_PODCAST_OUTPUT_MIB"])delete env[key];
const requestKey=randomBytes(32),callbackKey=randomBytes(32),storageKey=randomBytes(32),workerRoot=join(dir,"worker");
env.GIVER_PODCAST_WORKER_REQUEST_KEY=requestKey.toString("hex");env.GIVER_PODCAST_WORKER_CALLBACK_KEY=callbackKey.toString("hex");
let worker,workerBase,afterAdmission=null,callbackProof=false;
async function proveCanonicalCallback(scope){
 const path="/api/internal/podcast-worker/admission",body=JSON.stringify({op:"status",id:scope.id,capability:scope.capability}),time=String(Date.now()),nonce=randomBytes(16).toString("hex");
 const signature=(key,t,n)=>createHmac("sha256",key).update(JSON.stringify(["POST",path,t,n,createHash("sha256").update(body).digest("hex")])).digest("hex");
 const invoke=async(key,t,n)=>{const res=await fetch(base+path,{method:"POST",headers:{"content-type":"application/json","x-giver-worker-time":t,"x-giver-worker-nonce":n,"x-giver-worker-auth":signature(key,t,n)},body});return {status:res.status,body:await res.json()};};
 assert.deepEqual(await invoke(callbackKey,time,nonce),{status:200,body:{allowed:true}});
 assert.deepEqual(await invoke(callbackKey,time,nonce),{status:200,body:{allowed:false}});
 assert.deepEqual(await invoke(randomBytes(32),time,randomBytes(16).toString("hex")),{status:404,body:{allowed:false}});
 assert.deepEqual(await invoke(callbackKey,String(Date.now()-60000),randomBytes(16).toString("hex")),{status:404,body:{allowed:false}});
 callbackProof=true;
}
async function startWorker(){const actual=createWorkerAuthority({url:base+"/api/internal/podcast-worker/admission",callbackKey,fixture:true});worker=await createDurableWorker({root:workerRoot,requestKey,storageKey,authority:async scope=>{const allowed=await actual(scope);if(allowed&&scope.op==="process"&&!callbackProof)await proveCanonicalCallback(scope);if(allowed&&afterAdmission&&scope.op==="range"){const hook=afterAdmission;afterAdmission=null;await hook();}return allowed;},fixture:true});workerBase=await worker.listen();env.GIVER_PODCAST_WORKER_URL=workerBase;}
let app,browser,log="";const delay=ms=>new Promise(r=>setTimeout(r,ms));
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
async function context(who){const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});await ctx.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());await ctx.addCookies([...who.jar].map(([name,value])=>({name,value:decodeURIComponent(value),url:base})));return ctx;}

async function inspect(query,params=[]){await stop();db=new PGlite(join(dir,"db"));try{return (await db.query(query,params)).rows;}finally{await db.close();await start();}}
try{
 await startWorker();await start();for(const who of Object.values(users))await json(who,"/api/me");
 assert.equal((await json(owner,api+"?mine=1")).remote,true);
 assert.equal((await json(listener,api+"?mine=1")).canUpload,false);
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"]});
 const studioCtx=await context(owner),studio=await studioCtx.newPage();await studio.goto(base+"/podcasts/manage");
 await studio.getByLabel("Show title").fill("Synthetic Podcast");await studio.getByLabel("Show description").fill("Original voice-free fixture");await studio.getByRole("button",{name:"Create show",exact:true}).click();
 await studio.getByLabel("Episode title").fill("First silent episode");await studio.getByLabel("Episode description").fill("Synthetic silent fixture");
 const uploadButton=studio.getByRole("button",{name:"Upload recording for review"});await studio.getByLabel("Recording file").setInputFiles(silentPath);assert.equal(await uploadButton.isEnabled(),false);
 await studio.getByLabel("I own or am authorized to publish this original spoken recording",{exact:false}).check();
 const done=studio.waitForResponse(r=>r.url().includes("/api/podcasts/upload/")&&r.request().method()==="PUT");await uploadButton.click();const queued=await done;assert.equal(queued.status(),202);
 await studio.getByText("Recording queued.",{exact:false}).waitFor();
 await studio.getByText("pending",{exact:true}).waitFor({timeout:90000});await studioCtx.close();
 let mine=await json(owner,api+"?mine=1"),show=mine.shows[0].id,episode=mine.episodes[0].id;
 assert.equal(callbackProof,true,"Canonical callback valid, replay, forged HMAC and stale signature verified");assert.equal(mine.episodes[0].status,"pending");assert.equal((await json(listener,api)).shows.length,0);assert.equal((await call(listener,audio(episode))).status,404);
 assert.equal((await json(owner,review)).episodes.length,0);await json(owner,review,"POST",{id:episode,action:"approve",confirmed:true},404);
 const [asset]=await inspect("select m.id,m.podcast_remote_object_id as object_id,m.podcast_remote_length as length,m.podcast_remote_sha256 as sha256,octet_length(m.bytes) as bytes,j.state from media m join podcast_worker_jobs j on m.podcast_remote_object_id=j.object_id where j.episode_id=$1",[episode]);assert.equal(asset.state,"committed");assert.equal(asset.bytes,0);assert.ok(asset.length>20*1048576);assert.ok(mine.episodes[0].durationMs>=3599000);
 assert.equal((await fetch(workerBase+"/v1/objects/"+asset.object_id)).status,401);
 assert.equal((await fetch(workerBase+"/v1/objects/"+asset.object_id,{headers:durableHeaders(requestKey,"GET","/v1/objects/"+asset.object_id,{range:"bytes=0-3",capability:randomBytes(32).toString("hex")})})).status,404);
 assert.equal((await call(owner,"/api/media/"+asset.id)).status,404);
 const modCtx=await context(mod),moderation=await modCtx.newPage();await moderation.goto(base+"/podcasts/review");
 await moderation.getByRole("heading",{name:"First silent episode"}).waitFor();let audioRequests=0;moderation.on("request",r=>{if(r.url().includes("/api/podcasts/audio/"))audioRequests++;});await delay(250);assert.equal(audioRequests,0);
 const preview=moderation.waitForResponse(r=>r.url().includes("/api/podcasts/audio/"));await moderation.getByRole("button",{name:"▶ Play episode"}).click();assert.ok([200,206].includes((await preview).status()));
 await moderation.getByRole("button",{name:"Close player"}).click();await moderation.getByLabel("I have reviewed this exact recording",{exact:false}).check();await moderation.getByRole("button",{name:"Approve episode"}).click();await moderation.getByText("No independently reviewable episodes.").waitFor();await modCtx.close();
 const listenerCtx=await context(listener),page=await listenerCtx.newPage();let reads=0;page.on("request",r=>{if(r.url().includes("/api/podcasts/audio/"))reads++;});await page.goto(base+"/podcasts/"+show);
 await page.getByRole("heading",{name:"First silent episode"}).waitFor();await delay(250);assert.equal(reads,0);
 const played=page.waitForResponse(r=>r.url().includes("/api/podcasts/audio/"));await page.getByRole("button",{name:"▶ Play episode"}).click();assert.ok([200,206].includes((await played).status()));await listenerCtx.close();
 const full=await call(listener,audio(episode));assert.equal(full.status,200);const bytes=Buffer.from(await full.arrayBuffer());assert.equal(bytes.length,asset.length);assert.equal(createHash("sha256").update(bytes).digest("hex"),asset.sha256);assert.ok(!bytes.includes(Buffer.from("SYNTHETIC_PRIVATE")));
 const end=1048576+12345;const ranged=await call(listener,audio(episode),"GET",undefined,{range:"bytes=37-"+end});assert.equal(ranged.status,206);assert.match(ranged.headers.get("cache-control"),/no-store/);assert.deepEqual(Buffer.from(await ranged.arrayBuffer()),bytes.subarray(37,end+1));
 const suffix=await call(listener,audio(episode),"GET",undefined,{range:"bytes=-23"});assert.equal(suffix.status,206);assert.deepEqual(Buffer.from(await suffix.arrayBuffer()),bytes.subarray(-23));
 const open=await call(listener,audio(episode),"GET",undefined,{range:"bytes="+(asset.length-23)+"-"});assert.equal(open.status,206);assert.deepEqual(Buffer.from(await open.arrayBuffer()),bytes.subarray(-23));
 assert.equal((await call(listener,audio(episode),"GET",undefined,{range:"bytes=0-1,2-3"})).status,416);
 assert.equal((await call(listener,audio(episode),"HEAD")).status,200);assert.equal((await call(null,audio(episode))).status,401);
 await json(blocked,"/api/users/"+owner.handle+"/relate","POST",{action:"block"});assert.equal((await call(blocked,audio(episode))).status,404);
 await json(muted,"/api/users/"+owner.handle+"/relate","POST",{action:"mute"});assert.equal((await call(muted,audio(episode))).status,404);
 afterAdmission=async()=>{await json(owner,api,"POST",{action:"list_show",id:show,listed:false});};
 const interrupted=await call(listener,audio(episode),"GET",undefined,{range:"bytes=0-1023"});assert.equal(interrupted.status,404);assert.equal((await interrupted.arrayBuffer()).byteLength,0);
 assert.equal((await call(listener,audio(episode))).status,404);
 await json(owner,api,"POST",{action:"list_show",id:show,listed:true});
 await stop();env.GIVER_PODCAST_REMOTE_ENABLED="0";await start();assert.equal((await call(listener,audio(episode))).status,404);assert.equal((await json(listener,api)).shows.length,0);
 await stop();env.GIVER_PODCAST_REMOTE_ENABLED="1";await start();
 await worker.close();worker=null;assert.equal((await call(listener,audio(episode))).status,404);
 await stop();await startWorker();await start();const restarted=await call(listener,audio(episode),"GET",undefined,{range:"bytes=0-1023"});assert.equal(restarted.status,206);assert.deepEqual(Buffer.from(await restarted.arrayBuffer()),bytes.subarray(0,1024));
 const endpoint="/api/admin/podcast-readiness";
 assert.equal((await call(listener,endpoint,"POST",{action:"retry_remote_purges",confirmed:true})).status,403);
 assert.equal((await call(owner,endpoint,"POST",{action:"retry_remote_purges",confirmed:true},{"x-csrf-token":"wrong"})).status,403);
 const cleaned=await json(owner,endpoint,"POST",{action:"retry_remote_purges",confirmed:true});assert.equal(cleaned.pending,0);
 await worker.close();worker=null;
 const deletion=await json(owner,api,"POST",{action:"remove_episode",id:episode,confirmed:true});assert.equal(deletion.remoteMediaPurgePending,true);assert.equal((await call(listener,audio(episode))).status,404);
 const [pending]=await inspect("select state,receipt from podcast_remote_purges where object_id=$1",[asset.object_id]);assert.equal(pending.state,"pending");assert.equal(pending.receipt,null);assert.equal((await readdir(join(workerRoot,"objects"))).includes(asset.object_id),true);
 await stop();await startWorker();await start();await delay(31000);
 const actualRetry=await json(owner,endpoint,"POST",{action:"retry_remote_purges",confirmed:true});assert.equal(actualRetry.attempted,1);assert.equal(actualRetry.purged,1);assert.equal(actualRetry.pending,0);
 const [purge]=await inspect("select state,receipt from podcast_remote_purges where object_id=$1",[asset.object_id]);assert.equal(purge.state,"purged");assert.match(purge.receipt,/^[a-f0-9]{64}$/);assert.equal((await readdir(join(workerRoot,"objects"))).includes(asset.object_id),false);
 // Durable tombstone must survive a cold worker restart with same storage key.
 await stop();await worker.close();worker=null;await startWorker();await start();
 const [still]=await inspect("select state,receipt from podcast_remote_purges where object_id=$1",[asset.object_id]);assert.deepEqual(still,purge);
 console.log("Two real loopback servers: mobile rights upload 202, auto poll verified immutable receipt, independent preview/approval, no pre-click audio, full and >1MiB range byte equality, current block/unlist, callback replay/skew/signature rejection, private worker rejection, fail-closed worker outage/restart, and actual owner outbox retry of offline deletion to exact durable physical purge verified.");
}finally{if(browser)await browser.close();await stop();if(worker)await worker.close();await rm(dir,{recursive:true,force:true});}
