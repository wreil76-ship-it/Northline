// Actual Next web + isolated HTTPS direct listener, separate synthetic hostnames.
// Only local random users/certificates and generated silent audio. No real accounts or network.
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {mkdtemp,readdir,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn,execFileSync} from "node:child_process";
import {createServer as netServer} from "node:net";
import {request as httpRequest} from "node:http";
import {createServer as httpsServer,request as httpsRequest} from "node:https";
import {createRequire} from "node:module";
import {createDurableWorker,createWorkerAuthority} from "../media-worker/durable.mjs";
import {hashPassword} from "../src/lib/crypto.ts";
const driver=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=driver("playwright");
const dir=await mkdtemp(join(tmpdir(),"giver-podcast-worker-fixture-")),users={};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const pw=randomBytes(14).toString("base64url")+"A1",hash=await hashPassword(pw);
let db=new PGlite(join(dir,"db"));
try{
 await db.exec("create table schema_migrations(name text primary key)");
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations values($1)",[f]);}
 for(const key of ["owner","mod","listener","creator","heldcreator","reporter","young"]){
  const id=randomUUID(),handle="pod"+key,token=randomBytes(32).toString("base64url");users[key]={id,handle,token,jar:new Map([["nl_session",token]])};
  await db.query("insert into users(id,handle,display_name,email,password_hash,role,age_band,age_declared_at) values($1,$2,$3,$4,$5,$6,$7,now())",[id,handle,"Synthetic "+key,handle+"@fixture.invalid",hash,key==="mod"?"moderator":"user",key==="young"?"ineligible":"adult"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
}finally{await db.close();}
const silentPath=join(dir,"silent.mp3");
execFileSync("ffmpeg",["-nostdin","-v","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t","8","-c:a","libmp3lame","-b:a","48k","-metadata","artist=SYNTHETIC_PRIVATE_MARKER",silentPath]);
const silent=await readFile(silentPath);
async function certificate(name,host){
 const key=join(dir,name+".key"),cert=join(dir,name+".pem");
 execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN="+host,"-addext","subjectAltName=DNS:"+host],{stdio:"ignore"});
 return {key:await readFile(key),cert:await readFile(cert)};
}
const webTLS=await certificate("web","giver.localhost"),mediaTLS=await certificate("media","listen.giver.localhost");
const sock=netServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base="http://127.0.0.1:"+port;
const webServer=httpsServer(webTLS,(req,res)=>{
 const headers={...req.headers,"x-forwarded-proto":"https","x-forwarded-host":req.headers.host};
 const upstream=httpRequest(base+req.url,{method:req.method,headers},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});
 upstream.on("error",()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(upstream);
});
await new Promise(r=>webServer.listen(0,"127.0.0.1",r));
const webOrigin="https://giver.localhost:"+webServer.address().port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:"podowner",GIVER_PODCAST_UPLOAD_HANDLES:"podowner",GIVER_PODCASTS_ENABLED:"1",GIVER_PODCAST_REMOTE_ENABLED:"1",GIVER_PODCAST_DIRECT_ENABLED:"1",GIVER_PODCAST_WORKER_TEST_LOOPBACK:"1",GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_MEDIA_REVIEW_ENABLED:"1"};
for(const key of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY","GIVER_PODCAST_INPUT_MIB","GIVER_PODCAST_MAX_SECONDS","GIVER_PODCAST_OUTPUT_MIB"])delete env[key];
const requestKey=randomBytes(32),callbackKey=randomBytes(32),storageKey=randomBytes(32),workerRoot=join(dir,"worker");
env.GIVER_PODCAST_WORKER_REQUEST_KEY=requestKey.toString("hex");env.GIVER_PODCAST_WORKER_CALLBACK_KEY=callbackKey.toString("hex");
let worker,workerBase,mediaOrigin,afterAdmission=null,afterProcess=null,callbackCount=0,interruptedObjectId=null,deniedCommit=false;
async function startWorker(){
 const actual=createWorkerAuthority({url:base+"/api/internal/podcast-worker/admission",callbackKey,fixture:true});
 worker=await createDurableWorker({root:workerRoot,requestKey,storageKey,authority:async scope=>{
  assert.ok(!Object.keys(scope).some(k=>/user|email|password|session/i.test(k)),"No member identity in worker callback");
  callbackCount++;
  const allowed=await actual(scope);
  if(scope.id===interruptedObjectId&&scope.op==="commit"&&allowed!==true)deniedCommit=true;
  if(allowed===true&&scope.op==="direct-range"&&afterAdmission){const hook=afterAdmission;afterAdmission=null;await hook();}
  if(allowed===true&&scope.op==="process"&&afterProcess){const hook=afterProcess;afterProcess=null;await hook(scope);}
  return allowed;
 },fixture:true,direct:{host:"127.0.0.1",port:0,hostname:"listen.giver.localhost",origin:webOrigin,...mediaTLS}});
 workerBase=await worker.listen();mediaOrigin=worker.directOrigin();env.GIVER_PODCAST_WORKER_URL=workerBase;env.GIVER_PODCAST_DIRECT_ORIGIN=mediaOrigin;
}
let app,browser,log="";
async function start(){app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);for(let n=0;n<100;n++){try{if((await fetch(base+"/api/health")).ok)return;}catch{}await delay(200);}throw Error("Synthetic server not ready: "+log.slice(-1000));}
async function stop(){if(app?.exitCode===null){app.kill("SIGTERM");await new Promise(r=>app.once("exit",r));}}
async function call(who,path,method="GET",payload,extra={}){
 const jar=who?.jar??new Map(),headers=new Headers({cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin",...extra});
 if(method!=="GET"&&method!=="HEAD"&&!headers.has("x-csrf-token"))headers.set("x-csrf-token",decodeURIComponent(jar.get("nl_csrf")??""));
 let body;if(payload!==undefined){if(Buffer.isBuffer(payload)){body=payload;headers.set("content-type","application/octet-stream");}else{headers.set("content-type","application/json");body=JSON.stringify(payload);}}
 const r=await fetch(base+path,{method,headers,body});for(const c of r.headers.getSetCookie()){const part=c.split(";")[0],i=part.indexOf("=");jar.set(part.slice(0,i),part.slice(i+1));}return r;
}
async function json(who,path,method="GET",body,expected=200){const r=await call(who,path,method,body),data=await r.json();assert.equal(r.status,expected,method+" "+path+" "+JSON.stringify(data).slice(0,200));return data;}
const api="/api/podcasts",grantAPI=api+"/direct",review=api+"/review",creatorAPI="/api/admin/podcast-creators",audio=(id,mode="ordinary")=>api+"/audio/"+id+"?mode="+mode;
const {owner,mod,listener,creator,heldcreator,reporter,young}=users;
async function inspect(query,params=[]){await stop();db=new PGlite(join(dir,"db"));try{return (await db.query(query,params)).rows;}finally{await db.close();await start();}}
async function directCall(path,{method="GET",payload,cookie,range,origin=webOrigin,extra={}}={}){
 const u=new URL(mediaOrigin),body=payload===undefined?null:JSON.stringify(payload),headers={host:u.host,origin,"sec-fetch-site":"same-site","sec-fetch-mode":"cors","sec-fetch-dest":"empty",...extra};
 if(cookie)headers.cookie=cookie;if(range!==undefined)headers.range=range;
 if(body!==null){headers["content-type"]="application/json";headers["content-length"]=String(Buffer.byteLength(body));}
 return new Promise((resolve,reject)=>{
  const req=httpsRequest({hostname:"127.0.0.1",port:u.port,servername:u.hostname,path,method,headers,ca:mediaTLS.cert,rejectUnauthorized:true,agent:false},res=>{
   let chunks=[],n=0;res.on("data",b=>{n+=b.length;if(n>26*1048576)res.destroy();else chunks.push(b);});res.on("error",reject);res.on("aborted",()=>reject(Error("Direct response interrupted")));res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
  });req.on("error",reject);req.end(body??undefined);
 });
}
const playPath=id=>"/v1/play/"+id;
async function makeGrant(who,id){return json(who,grantAPI,"POST",{action:"create",episodeId:id,mode:"ordinary"},201);}
async function bootstrap(grant,cookie){return directCall("/v1/play/bootstrap",{method:"POST",payload:{playId:grant.playId,token:grant.bootstrapToken},cookie});}
async function context(who){
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block",ignoreHTTPSErrors:true});
 await ctx.route("**/*",r=>[webOrigin,mediaOrigin].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
 await ctx.addCookies([...who.jar].map(([name,value])=>({name,value:decodeURIComponent(value),url:webOrigin,secure:true,httpOnly:name==="nl_session",sameSite:"Lax"})));return ctx;
}
async function approveUI(page,who){
 await page.goto(webOrigin+"/admin/podcast-readiness");
 await page.getByRole("heading",{name:"Approved podcast creator"}).waitFor();
 const button=page.getByRole("button",{name:"Approve creator",exact:true});
 await page.getByLabel("Existing Giv’er handle").fill(who.handle);
 const check=page.getByLabel("I approve this existing account for podcast uploads only.");
 assert.equal(await button.isEnabled(),false,"Explicit approval confirmation required");
 await check.check();
 const done=page.waitForResponse(r=>r.url().endsWith(creatorAPI)&&r.request().method()==="POST");await button.click();assert.ok([200,201].includes((await done).status()));
 await page.getByText("@"+who.handle,{exact:true}).waitFor();
}
async function uploadAPI(who,show,title){
 const id=(await json(who,api,"POST",{action:"prepare_episode",showId:show,title,description:"Synthetic silence",rightsConfirmed:true},201)).id;
 const r=await call(who,api+"/upload/"+id,"PUT",silent,{"x-giver-podcast-rights":"original-spoken-audio-authorized"});assert.equal(r.status,202);
 for(let n=0;n<30;n++){await delay(1000);await json(who,api,"POST",{action:"refresh_remote_jobs"});const e=(await json(who,api+"?mine=1")).episodes.find(e=>e.id===id);if(e.status==="pending")return id;if(e.status==="failed")throw Error("Synthetic upload failed");}
 throw Error("Synthetic upload did not reach pending");
}
async function assetFor(episode){const [asset]=await inspect("select m.id,m.podcast_remote_object_id as object_id,m.podcast_remote_length as length,m.podcast_remote_sha256 as sha256,octet_length(m.bytes) as bytes from media m join podcast_episodes e on e.media_id=m.id where e.id=$1",[episode]);assert.ok(asset?.object_id);assert.equal(asset.bytes,0);return asset;}
async function purgeFor(object){const rows=await inspect("select state,receipt from podcast_remote_purges where object_id=$1",[object]);return rows[0];}
try{
 await startWorker();await start();for(const who of Object.values(users))await json(who,"/api/me");
 assert.equal((await json(creator,api+"?mine=1")).canUpload,false);
 assert.equal((await call(creator,creatorAPI)).status,403);assert.equal((await call(mod,creatorAPI)).status,403);assert.equal((await call(creator,"/api/admin/podcast-readiness")).status,403);
 assert.equal((await call(creator,creatorAPI,"POST",{action:"approve",handle:creator.handle,confirmed:true})).status,403);
 assert.equal((await call(creator,api,"POST",{action:"create_show",title:"Unauthorized",description:""})).status,400);
 assert.equal((await json(owner,creatorAPI)).creator,null);
 for(const bad of [young,mod,owner])assert.ok((await call(owner,creatorAPI,"POST",{action:"approve",handle:bad.handle,confirmed:true})).status>=400);
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--disable-gpu","--renderer-process-limit=1","--no-proxy-server","--disable-quic","--host-resolver-rules=MAP giver.localhost 127.0.0.1, MAP listen.giver.localhost 127.0.0.1, EXCLUDE localhost, EXCLUDE 127.0.0.1"]});
 let ownerCtx=await context(owner),adminPage=await ownerCtx.newPage();await approveUI(adminPage,creator);await ownerCtx.close();
 assert.deepEqual((await json(owner,creatorAPI)).creator,{accountId:creator.id,handle:creator.handle,status:"approved"});
 assert.equal((await json(creator,api+"?mine=1")).canUpload,true);
 assert.equal((await call(creator,creatorAPI)).status,403);assert.equal((await call(creator,"/api/admin/podcast-readiness")).status,403);
 assert.equal((await call(owner,creatorAPI,"POST",{action:"approve",handle:heldcreator.handle,confirmed:true})).status,409);
 const studioCtx=await context(creator),studio=await studioCtx.newPage();await studio.goto(webOrigin+"/podcasts/manage");
 await studio.getByLabel("Show title").fill("Ordinary creator show");await studio.getByLabel("Show description").fill("Synthetic voice-free fixture");await studio.getByRole("button",{name:"Create show",exact:true}).click();
 await studio.getByLabel("Episode title").fill("First ordinary silence");await studio.getByLabel("Episode description").fill("Synthetic source");
 const upload=studio.getByRole("button",{name:"Upload recording for review"});await studio.getByLabel("Recording file").setInputFiles(silentPath);assert.equal(await upload.isEnabled(),false);
 await studio.getByLabel("I own or am authorized to publish this original spoken recording",{exact:false}).check();
 const queue=studio.waitForResponse(r=>r.url().includes("/api/podcasts/upload/")&&r.request().method()==="PUT");await upload.click();assert.equal((await queue).status(),202);
 await studio.getByText("pending",{exact:true}).waitFor({timeout:90000});await studioCtx.close();
 const mine=await json(creator,api+"?mine=1"),show=mine.shows[0].id,episode=mine.episodes[0].id;
 assert.equal(mine.episodes[0].status,"pending");assert.equal((await json(listener,api)).shows.length,0);
 assert.equal((await call(creator,review,"POST",{id:episode,action:"approve",confirmed:true})).status,403);
 assert.equal((await call(listener,audio(episode))).status,404);
 const modCtx=await context(mod),moderation=await modCtx.newPage();await moderation.goto(webOrigin+"/podcasts/review");
 await moderation.getByRole("heading",{name:"First ordinary silence"}).waitFor();const preview=moderation.waitForResponse(r=>r.url().includes("/api/podcasts/audio/"));await moderation.getByRole("button",{name:"▶ Play episode"}).click();assert.ok([200,206].includes((await preview).status()));await moderation.getByRole("button",{name:"Close player"}).click();
 await moderation.getByLabel("I have reviewed this exact recording",{exact:false}).check();await moderation.getByRole("button",{name:"Approve episode"}).click();await moderation.getByText("No independently reviewable episodes.").waitFor();await modCtx.close();
 const asset=await assetFor(episode);assert.equal((await json(listener,api+"?showId="+show)).episodes[0].directAvailable,true);
 const listenerCtx=await context(listener),listenPage=await listenerCtx.newPage(),mediaRequests=[],proxyRequests=[];listenPage.on("request",r=>{if(new URL(r.url()).origin===mediaOrigin)mediaRequests.push(r);if(r.url().includes("/api/podcasts/audio/"))proxyRequests.push(r);});
 await listenPage.goto(webOrigin+"/podcasts/"+show);await listenPage.getByRole("heading",{name:"First ordinary silence"}).waitFor();await delay(250);assert.equal(mediaRequests.length,0);
 const directAudio=listenPage.waitForResponse(r=>r.url().startsWith(mediaOrigin+"/v1/play/")&&!r.url().endsWith("/bootstrap")&&r.request().method()==="GET");await listenPage.getByRole("button",{name:"Play directly from media server"}).click();
 let played;try{played=await Promise.race([directAudio,delay(4000).then(()=>null)]);}catch{}if(!played){await listenPage.getByLabel("Podcast audio").evaluate(a=>a.play());played=await directAudio;}
 assert.ok([200,206].includes(played.status()));assert.equal(proxyRequests.length,0);const headers=await played.request().allHeaders();assert.match(headers.cookie,/^__Host-giver-podcast-listen=[a-f0-9]{64}$/);assert.doesNotMatch(headers.cookie,/nl_session|nl_csrf/);await listenPage.getByRole("button",{name:"Close player"}).click();await listenerCtx.close();
 console.log("Ordinary creator mobile admin enrollment, real Studio upload/review and direct listener playback verified.");

 // Place the owner UI in confirmation state. Revoke during the exact canonical process admission.
 ownerCtx=await context(owner);adminPage=await ownerCtx.newPage();await adminPage.goto(webOrigin+"/admin/podcast-readiness");await adminPage.getByRole("button",{name:"Revoke creator access",exact:true}).click();
 const confirm=adminPage.getByRole("button",{name:"Confirm revoke creator access",exact:true});await confirm.waitFor();
 const inFlight=(await json(creator,api,"POST",{action:"prepare_episode",showId:show,title:"Interrupted ordinary upload",description:"Synthetic",rightsConfirmed:true},201)).id;
 let revokedResolve,revokedReject;
 const revoked=new Promise((resolve,reject)=>{revokedResolve=resolve;revokedReject=reject;});
 afterProcess=async scope=>{try{
  interruptedObjectId=scope.id;
  const t=Date.now(),response=adminPage.waitForResponse(r=>r.url().endsWith(creatorAPI)&&r.request().postData()?.includes('"action":"revoke"'));
  await confirm.click();const result=await response;assert.equal(result.status(),200);const data=await result.json();assert.equal(data.creator,null);assert.equal(data.cancelledJobs,1);assert.equal(data.remoteMediaPurgePending,true);assert.ok(Date.now()-t<2800,"Real canonical revocation before worker process callback deadline");revokedResolve(data);
 }catch(e){revokedReject(e);throw e;}};
 const inFlightUpload=await call(creator,api+"/upload/"+inFlight,"PUT",silent,{"x-giver-podcast-rights":"original-spoken-audio-authorized"});assert.equal(inFlightUpload.status,202);await Promise.race([revoked,delay(15000).then(()=>{throw Error("In-flight revocation callback missing");})]);
 assert.equal((await json(owner,creatorAPI)).creator,null);assert.equal((await json(creator,api+"?mine=1")).canUpload,false);
 assert.equal((await call(creator,api,"POST",{action:"prepare_episode",showId:show,title:"Denied new episode",description:"",rightsConfirmed:true})).status,400);
 assert.ok((await call(creator,api+"/upload/"+inFlight,"PUT",silent,{"x-giver-podcast-rights":"original-spoken-audio-authorized"})).status>=400);
 let diskState;for(let n=0;n<40;n++){diskState=JSON.parse(await readFile(join(workerRoot,"jobs",interruptedObjectId+".json"),"utf8")).body.state;if(diskState==="failed")break;await delay(500);}
 assert.equal(diskState,"failed");assert.equal(deniedCommit,true,"Commit callback denied by current canonical creator revocation, with app still running");
 const [stopped]=await inspect("select j.object_id,j.state,e.media_id from podcast_worker_jobs j join podcast_episodes e on e.id=j.episode_id where e.id=$1",[inFlight]);assert.equal(stopped.state,"failed");assert.equal(stopped.media_id,null);
 assert.equal((await readdir(join(workerRoot,"objects"))).includes(stopped.object_id),false);
 const pending=await purgeFor(stopped.object_id);assert.equal(pending.state,"pending");assert.equal(pending.receipt,null);
 // Revocation concerns new work, not existing published audio.
 const still=await makeGrant(listener,episode),boot=await bootstrap(still);assert.equal(boot.status,204);assert.equal((await directCall(playPath(still.playId),{cookie:boot.headers["set-cookie"][0].split(";")[0],range:"bytes=0-15"})).status,206);
 await json(creator,api,"POST",{action:"list_show",id:show,listed:false});assert.equal((await call(listener,audio(episode))).status,404);
 const erase=await json(creator,api,"POST",{action:"remove_episode",id:episode,confirmed:true});assert.equal(erase.remoteMediaPurgePending,false);
 const deleted=await purgeFor(asset.object_id);assert.equal(deleted.state,"purged");assert.match(deleted.receipt,/^[a-f0-9]{64}$/);assert.ok(!(await readdir(join(workerRoot,"objects"))).includes(asset.object_id));
 await json(creator,api,"POST",{action:"remove_show",id:show,confirmed:true});const interruptedPurge=await purgeFor(stopped.object_id);assert.equal(interruptedPurge.state,"purged");assert.match(interruptedPurge.receipt,/^[a-f0-9]{64}$/);
 console.log("Real owner mobile in-flight revoke fails commit, denies new uploads, preserves old approval until creator unlists/deletes, and exact purges verified.");

 // Second enrolled non-admin creator: account deletion purges unheld content but preserves lawful safety hold.
 await approveUI(adminPage,heldcreator);
 const holdShow=(await json(heldcreator,api,"POST",{action:"create_show",title:"Synthetic hold creator",description:""},201)).id;
 const heldEpisode=await uploadAPI(heldcreator,holdShow,"Held silence"),ordinaryEpisode=await uploadAPI(heldcreator,holdShow,"Unheld silence");
 await json(mod,review,"POST",{id:heldEpisode,action:"approve",confirmed:true});await json(mod,review,"POST",{id:ordinaryEpisode,action:"approve",confirmed:true});
 const heldAsset=await assetFor(heldEpisode),ordinaryAsset=await assetFor(ordinaryEpisode);
 await json(reporter,"/api/reports","POST",{targetType:"podcast_episode",episodeId:heldEpisode,category:"child_safety",details:"SYNTHETIC_ONLY"},201);
 const cases=(await json(owner,"/api/moderation?category=child_safety")).reports,child=cases.find(r=>r.child_safety_case?.targetType==="podcast_episode").id;
 const hold=await json(owner,"/api/admin/child-safety-holds?report="+child);assert.equal(hold.attachments.length,1);
 const future=new Date(Date.now()+86400000*3).toISOString().slice(0,10),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10),basis={confirmed:true,authority:"Synthetic fixture authority",rationale:"Synthetic selected recording",lawfulUntil:future,reviewOn:tomorrow};
 const held=await json(owner,"/api/admin/child-safety-holds","POST",{action:"create",mediaIds:[hold.attachments[0].id],reportId:child,...basis},201);
 await json(heldcreator,"/api/account","DELETE",{password:pw,confirmed:true});assert.equal((await json(owner,creatorAPI)).creator,null);
 assert.equal((await call(listener,audio(ordinaryEpisode))).status,404);assert.equal((await call(listener,audio(heldEpisode))).status,404);
 const [heldRow]=await inspect("select owner_id,safety_quarantined,podcast_remote_object_id from media where id=$1",[heldAsset.id]);assert.equal(heldRow.owner_id,null);assert.equal(heldRow.safety_quarantined,true);assert.equal(heldRow.podcast_remote_object_id,heldAsset.object_id);
 assert.ok((await readdir(join(workerRoot,"objects"))).includes(heldAsset.object_id));assert.equal(await purgeFor(heldAsset.object_id),undefined);
 const purged=await purgeFor(ordinaryAsset.object_id);assert.equal(purged.state,"purged");assert.match(purged.receipt,/^[a-f0-9]{64}$/);assert.ok(!(await readdir(join(workerRoot,"objects"))).includes(ordinaryAsset.object_id));
 await json(owner,"/api/admin/child-safety-holds","POST",{action:"dispose",caseId:held.caseId,confirmed:true,authority:"Synthetic fixture authority",rationale:"Authorized synthetic disposition",earlyReleaseBasis:"Synthetic early release"});
 const final=await purgeFor(heldAsset.object_id);assert.equal(final.state,"purged");assert.match(final.receipt,/^[a-f0-9]{64}$/);assert.ok(!(await readdir(join(workerRoot,"objects"))).includes(heldAsset.object_id));
 const [roles]=await inspect("select role from users where id=$1",[creator.id]);assert.equal(roles.role,"user");
 await ownerCtx.close();console.log("PASS: ordinary creator enrollment never grants administration, account deletion clears single enrollment and purges unheld recording, lawful hold survives account deletion and only authorized exact disposal removes held recording.");
}finally{await browser?.close();await stop();await worker?.close();webServer.closeAllConnections();await new Promise(r=>webServer.close(r));await rm(dir,{recursive:true,force:true});}
