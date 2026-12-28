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
 for(const key of ["owner","mod","listener","reader","blocked","reporter","young"]){
  const id=randomUUID(),handle="pod"+key,token=randomBytes(32).toString("base64url");users[key]={id,handle,token,jar:new Map([["nl_session",token]])};
  await db.query("insert into users(id,handle,display_name,email,password_hash,role,age_band,age_declared_at) values($1,$2,$3,$4,$5,$6,$7,now())",[id,handle,"Synthetic "+key,handle+"@fixture.invalid",hash,key==="mod"?"moderator":"user",key==="young"?"ineligible":"adult"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
}finally{await db.close();}
const silentPath=join(dir,"silent.mp3");
execFileSync("ffmpeg",["-nostdin","-v","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t","3600","-c:a","libmp3lame","-b:a","48k","-metadata","artist=SYNTHETIC_PRIVATE_MARKER",silentPath]);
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
let worker,workerBase,mediaOrigin,afterAdmission=null,callbackCount=0;
async function startWorker(){
 const actual=createWorkerAuthority({url:base+"/api/internal/podcast-worker/admission",callbackKey,fixture:true});
 worker=await createDurableWorker({root:workerRoot,requestKey,storageKey,authority:async scope=>{
  assert.ok(!Object.keys(scope).some(k=>/user|email|password|session/i.test(k)),"No member identity in worker callback");
  callbackCount++;
  const allowed=await actual(scope);
  if(allowed===true&&scope.op==="direct-range"&&afterAdmission){const hook=afterAdmission;afterAdmission=null;await hook();}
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
const api="/api/podcasts",grantAPI=api+"/direct",review=api+"/review",audio=(id,mode="ordinary")=>api+"/audio/"+id+"?mode="+mode;
const {owner,mod,listener,reader,blocked,reporter,young}=users;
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
try{
 await startWorker();await start();for(const who of Object.values(users))await json(who,"/api/me");
 const show=(await json(owner,api,"POST",{action:"create_show",title:"Synthetic direct show",description:"Voice-free synthetic fixture"},201)).id;
 const episode=(await json(owner,api,"POST",{action:"prepare_episode",showId:show,title:"Synthetic hour silence",description:"Original synthetic fixture",rightsConfirmed:true},201)).id;
 const uploaded=await call(owner,api+"/upload/"+episode,"PUT",silent,{"x-giver-podcast-rights":"original-spoken-audio-authorized"});assert.equal(uploaded.status,202);
 let episodeStatus;for(let n=0;n<18;n++){await delay(3000);await json(owner,api,"POST",{action:"refresh_remote_jobs"});episodeStatus=(await json(owner,api+"?mine=1")).episodes[0].status;if(episodeStatus==="pending")break;}assert.equal(episodeStatus,"pending");
 await json(listener,grantAPI,"POST",{action:"create",episodeId:episode,mode:"ordinary"},404);
 await json(mod,grantAPI,"POST",{action:"create",episodeId:episode,mode:"review"},400);
 await json(mod,review,"POST",{id:episode,action:"approve",confirmed:true});
 const [asset]=await inspect("select podcast_remote_object_id as object_id,podcast_remote_sha256 as sha256,podcast_remote_length as length,octet_length(bytes) as bytes from media where id=(select media_id from podcast_episodes where id=$1)",[episode]);
 assert.equal(asset.bytes,0);assert.ok(asset.length>20*1048576);console.log("Synthetic full-hour remote receipt committed and independently approved.");
 assert.equal((await json(listener,api+"?showId="+show)).episodes[0].directAvailable,true);
 assert.equal((await call(young,grantAPI,"POST",{action:"create",episodeId:episode,mode:"ordinary"})).status,403);
 assert.equal((await call(listener,grantAPI,"POST",{action:"create",episodeId:episode,mode:"ordinary"},{"x-csrf-token":"wrong"})).status,403);
 // Exact HTTPS direct origin, no raw or unsigned playback; grant ID by itself is not a bearer.
 const grant=await makeGrant(reader,episode);assert.equal(grant.mediaOrigin,mediaOrigin);assert.notEqual(grant.playId,asset.object_id);
 assert.equal((await directCall(playPath(grant.playId))).status,404);
 const boot=await bootstrap(grant);assert.equal(boot.status,204);assert.equal(boot.body.length,0);
 const cookieHeader=boot.headers["set-cookie"][0],cookie=cookieHeader.split(";")[0];
 assert.match(cookieHeader,/^__Host-giver-podcast-listen=/);assert.match(cookieHeader,/Secure/);assert.match(cookieHeader,/HttpOnly/);assert.match(cookieHeader,/SameSite=Strict/);assert.doesNotMatch(cookieHeader,/Domain=/i);
 assert.equal((await bootstrap(grant,cookie)).status,404,"Single-use bootstrap replay refused");
 assert.equal((await directCall(playPath(grant.playId),{cookie,origin:"https://untrusted.test"})).status,404);
 assert.equal((await directCall(playPath(grant.playId),{cookie:cookie+"; nl_session=SYNTHETIC_FORBIDDEN"})).status,404);
 assert.equal((await directCall("/v1/objects/"+asset.object_id,{cookie})).status,404);
 assert.equal((await directCall(playPath(grant.playId),{cookie,range:"bytes=0-1,2-3"})).status,404);
 const full=await directCall(playPath(grant.playId),{cookie});assert.equal(full.status,200);assert.equal(full.body.length,asset.length);assert.equal(createHash("sha256").update(full.body).digest("hex"),asset.sha256);
 const cross=await directCall(playPath(grant.playId),{cookie,range:"bytes=37-1060920"});assert.equal(cross.status,206);assert.deepEqual(cross.body,full.body.subarray(37,1060921));assert.match(cross.headers["cache-control"],/no-store/);
 const suffix=await directCall(playPath(grant.playId),{cookie,range:"bytes=-23"});assert.equal(suffix.status,206);assert.deepEqual(suffix.body,full.body.subarray(-23));
 const head=await directCall(playPath(grant.playId),{method:"HEAD",cookie});assert.equal(head.status,200);assert.equal(head.body.length,0);assert.equal(head.headers["content-length"],String(asset.length));
 // Revoke between the two live range admissions; no new bytes or range metadata.
 afterAdmission=async()=>{await json(owner,api,"POST",{action:"list_show",id:show,listed:false});};
 const denied=await directCall(playPath(grant.playId),{cookie,range:"bytes=0-1023"});assert.equal(denied.status,404);assert.equal(denied.body.length,0);assert.equal(denied.headers["content-range"],undefined);
 await json(owner,api,"POST",{action:"list_show",id:show,listed:true});
 const [budget]=await inspect("select (select coalesce(sum(bytes),0)::text from podcast_direct_bandwidth_month) as direct,(select coalesce(sum(bytes),0)::text from podcast_bandwidth_month) as proxy");
 const exact=full.body.length+cross.body.length+suffix.body.length+1024;
 assert.equal(Number(budget.direct),exact);assert.equal(Number(budget.proxy),0);
 const workerLedger=JSON.parse(await readFile(join(workerRoot,"control.json"),"utf8")).body;
 assert.equal(workerLedger.version,2);assert.equal(workerLedger.directBytes,exact);assert.equal(workerLedger.bytes,0);
 console.log("Raw direct full/ranges/HEAD/revocation and exact independent canonical/worker ledgers verified.");
 // Actual mobile browser has two distinct synthetic HTTPS hostnames (same-site, cross-origin).
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--no-proxy-server","--disable-quic","--host-resolver-rules=MAP giver.localhost 127.0.0.1, MAP listen.giver.localhost 127.0.0.1, EXCLUDE localhost, EXCLUDE 127.0.0.1"]});
 const ctx=await context(listener),page=await ctx.newPage(),directRequests=[],proxyRequests=[];
 page.on("request",r=>{if(new URL(r.url()).origin===mediaOrigin)directRequests.push(r);if(r.url().includes("/api/podcasts/audio/"))proxyRequests.push(r);});
 const nav=await page.goto(webOrigin+"/podcasts/"+show);assert.ok(nav);assert.match(nav.headers()["content-security-policy"],/https:\/\/listen\.giver\.localhost/);assert.equal(nav.headers()["referrer-policy"],"no-referrer");
 await page.getByRole("heading",{name:"Synthetic hour silence"}).waitFor();await page.getByText("which receives your connection IP address",{exact:false}).waitFor();await delay(300);assert.equal(directRequests.length,0);assert.equal(proxyRequests.length,0);
 const browserGrant=page.waitForResponse(r=>r.url().endsWith(grantAPI)&&r.request().method()==="POST"),browserBoot=page.waitForResponse(r=>r.url()===mediaOrigin+"/v1/play/bootstrap"&&r.request().method()==="POST"),browserAudio=page.waitForResponse(r=>r.url().startsWith(mediaOrigin+"/v1/play/")&&!r.url().endsWith("/bootstrap")&&r.request().method()==="GET");
 await page.getByRole("button",{name:"Play directly from media server"}).click();
 const bg=await (await browserGrant).json();assert.equal(bg.mediaOrigin,mediaOrigin);assert.equal((await browserBoot).status(),204);
 let played;
 try{played=await Promise.race([browserAudio,delay(4000).then(()=>null)]);}catch{}
 if(!played){await page.getByLabel("Podcast audio").evaluate(a=>a.play());played=await browserAudio;}
 assert.ok([200,206].includes(played.status()));assert.equal(proxyRequests.length,0,"Direct browser path must not proxy audio bytes through Giv’er");
 const audioHeaders=await played.request().allHeaders();assert.match(audioHeaders.cookie,/^__Host-giver-podcast-listen=[a-f0-9]{64}$/);assert.doesNotMatch(audioHeaders.cookie,/nl_session|nl_csrf/);
 assert.equal(new URL(played.url()).pathname,playPath(bg.playId));assert.equal(new URL(played.url()).search,"");assert.ok(!played.url().includes(bg.bootstrapToken));
 const directCookies=await ctx.cookies(mediaOrigin),webCookies=await ctx.cookies(webOrigin);
 const directCookie=directCookies.find(c=>c.name==="__Host-giver-podcast-listen");assert.ok(directCookie?.secure&&directCookie?.httpOnly&&directCookie?.sameSite==="Strict");assert.equal(directCookie.domain,"listen.giver.localhost");assert.ok(!webCookies.some(c=>c.name==="__Host-giver-podcast-listen"));
 const ownRequest=page.waitForRequest(r=>r.url()===webOrigin+"/api/me");await page.evaluate(()=>fetch("/api/me",{cache:"no-store"}));const ownHeaders=await (await ownRequest).allHeaders();assert.match(ownHeaders.cookie,/nl_session=/);assert.doesNotMatch(ownHeaders.cookie,/__Host-giver-podcast-listen/);
 const renewal=await page.waitForResponse(r=>r.url().endsWith(grantAPI)&&r.request().method()==="POST"&&r.request().postData()?.includes('"action":"renew"'),{timeout:65000});assert.equal(renewal.status(),200);console.log("Mobile direct cookie isolation and authenticated grant renewal verified.");
 const revoke=page.waitForResponse(r=>r.url().endsWith(grantAPI)&&r.request().postData()?.includes('"action":"revoke"'));await page.getByRole("button",{name:"Close player"}).click();assert.equal((await revoke).status(),200);
 assert.equal((await directCall(playPath(bg.playId),{cookie:directCookie.name+"="+directCookie.value,range:"bytes=0-1"})).status,404);
 const proxyAudio=page.waitForResponse(r=>r.url().includes("/api/podcasts/audio/")&&r.request().method()==="GET");await page.getByRole("button",{name:"▶ Play episode",exact:true}).click();assert.ok([200,206].includes((await proxyAudio).status()));await page.getByRole("button",{name:"Close player"}).click();await ctx.close();
 // Disable direct flag independently: prior direct authorization denied and regular path remains.
 await stop();env.GIVER_PODCAST_DIRECT_ENABLED="0";await start();assert.equal((await json(listener,api+"?showId="+show)).episodes[0].directAvailable,false);assert.equal((await directCall(playPath(grant.playId),{cookie,range:"bytes=0-1"})).status,404);assert.equal((await call(listener,audio(episode),"HEAD")).status,200);
 await stop();env.GIVER_PODCAST_DIRECT_ENABLED="1";env.GIVER_PODCAST_DIRECT_MEMBER_MONTHLY_MIB="1025";await start();
 assert.equal((await json(listener,api+"?showId="+show)).episodes[0].directAvailable,false);assert.equal((await call(listener,audio(episode),"HEAD")).status,200);
 await stop();delete env.GIVER_PODCAST_DIRECT_MEMBER_MONTHLY_MIB;await start();
 // Immediate canonical child-safety withdrawal blocks direct admission and new grants.
 const fresh=await makeGrant(reader,episode),newBoot=await bootstrap(fresh,cookie);assert.equal(newBoot.status,204);
 await json(reporter,"/api/reports","POST",{targetType:"podcast_episode",episodeId:episode,category:"child_safety",details:"SYNTHETIC_ONLY"},201);
 assert.equal((await directCall(playPath(fresh.playId),{cookie,range:"bytes=0-1"})).status,404);await json(reader,grantAPI,"POST",{action:"create",episodeId:episode,mode:"ordinary"},404);assert.equal((await call(owner,audio(episode,"own"))).status,404);
 assert.ok(callbackCount>20);
 console.log("PASS actual separate HTTPS host mobile direct opt-in, no Giv’er login cookies or raw bearer URLs, full-hour digest, exact range and live unlist block, renew/revoke, safe regular player, remote flag-off and child safety withdrawal.");
}finally{await browser?.close();await stop();await worker?.close();webServer.closeAllConnections();await new Promise(r=>webServer.close(r));await rm(dir,{recursive:true,force:true});}
