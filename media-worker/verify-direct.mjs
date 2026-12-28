// Disposable HTTPS browser protocol fixture, real HMAC callback and encrypted worker storage.
import assert from "node:assert/strict";
import {randomBytes,randomUUID,createHash,createHmac} from "node:crypto";
import {createServer} from "node:http";
import {request as httpsRequest} from "node:https";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createDurableWorker,createWorkerAuthority,durableHeaders,verifyProductionPrivateTLS} from "./durable.mjs";
import {validateDirectConfig} from "./direct.mjs";
const exec=promisify(execFile),MiB=1048576,delay=ms=>new Promise(r=>setTimeout(r,ms)),root=await mkdtemp(join(tmpdir(),"giver-direct-proof-"));
const objectId=randomUUID(),jobCapability=randomBytes(32).toString("hex"),requestKey=randomBytes(32),callbackKey=randomBytes(32),storageKey=randomBytes(32),origin="https://giver.localhost:4443";
const sha=v=>createHash("sha256").update(v).digest("hex"),grants=new Map(),requests=new Map(),nonces=new Set(),calls=[];
let online=true,visible=true,denyAfterFirst=false,receipt,worker,base,port,proxyLimit=1024*MiB,directLimit=3*MiB;
const callback=createServer(async(req,res)=>{
 try{
  const parts=[];for await(const part of req)parts.push(part);const bytes=Buffer.concat(parts),time=req.headers["x-giver-worker-time"],nonce=req.headers["x-giver-worker-nonce"];
  assert.equal(req.method,"POST");assert.equal(req.url,"/api/internal/podcast-worker/admission");assert.equal(req.headers["x-giver-worker-auth"],createHmac("sha256",callbackKey).update(JSON.stringify(["POST",req.url,time,nonce,sha(bytes)])).digest("hex"));
  assert.equal(req.headers.cookie,undefined);assert.equal(req.headers.authorization,undefined);assert.ok(!nonces.has(nonce));nonces.add(nonce);
  const scope=JSON.parse(bytes);calls.push(scope);let reply={allowed:false};
  if(!online){res.writeHead(503);return res.end();}
  if(scope.op==="direct-bootstrap"){
   const grant=grants.get(scope.id);if(grant&&!grant.hash&&grant.token===scope.capability){grant.hash=scope.cookieHash;reply={allowed:true};}
  }else if(scope.op.startsWith("direct-")){
   const grant=grants.get(scope.id);
   if(visible&&grant?.hash===scope.capability&&receipt){
    if(scope.op==="direct-open"){
     const {method,range,requestId}=scope;let start=0,end=receipt.length-1,status=200;
     if(method==="HEAD"){start=null;end=null;}
     else if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m)throw Error("bad");status=206;if(!m[1])start=receipt.length-Number(m[2]);else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}}
     const count=method==="HEAD"?0:end-start+1;requests.set(requestId,{id:scope.id,start,end,next:start,checks:0,method});reply={allowed:true,objectId,length:receipt.length,start,end,count,status};
    }else{
     const r=requests.get(scope.requestId);
     if(r?.id===scope.id&&scope.objectId===objectId){
      if(scope.op==="direct-head"&&r.method==="HEAD"&&r.checks<2){r.checks++;reply={allowed:true};}
      else if(scope.op==="direct-range"&&r.method==="GET"&&scope.start===r.next&&scope.end===Math.min(r.end,r.next+MiB-1)&&!(denyAfterFirst&&scope.start>=MiB)){r.checks++;if(r.checks%2===0)r.next=scope.end+1;reply={allowed:true};}
     }
    }
   }
  }else if(scope.id===objectId&&scope.capability===jobCapability){reply={allowed:true};}
  const payload=Buffer.from(JSON.stringify(reply));res.writeHead(200,{"content-type":"application/json","content-length":payload.length});res.end(payload);
 }catch{res.writeHead(403);res.end();}
});
try{
 await new Promise(r=>callback.listen(0,"127.0.0.1",r));const url="http://127.0.0.1:"+callback.address().port+"/api/internal/podcast-worker/admission";
 await exec("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=listen.giver.localhost","-addext","subjectAltName=DNS:listen.giver.localhost","-keyout",join(root,"tls.key"),"-out",join(root,"tls.pem")]);
 const key=await readFile(join(root,"tls.key")),cert=await readFile(join(root,"tls.pem"));
 // Production configuration check only: disposable certificates, no DNS or live connection.
 async function syntheticCert(name,hostname){await exec("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",name+".key","-out",name+".pem","-days","1","-subj","/CN="+hostname,"-addext","subjectAltName=DNS:"+hostname],{cwd:root});return {key:await readFile(join(root,name+".key")),cert:await readFile(join(root,name+".pem"))};}
 const privateTLS=await syntheticCert("synthetic-private","podcast-media.joingiver.ca"),publicTLS=await syntheticCert("synthetic-public","listen.joingiver.ca");
 assert.equal(verifyProductionPrivateTLS({...privateTLS,port:443}),true);assert.equal(verifyProductionPrivateTLS({...privateTLS,port:8443}),true);
 assert.throws(()=>verifyProductionPrivateTLS({...privateTLS,port:8444}),/Exact private/);assert.throws(()=>verifyProductionPrivateTLS({...publicTLS,port:8443}),/Exact private/);
 const productionDirect={...publicTLS,host:"127.0.0.1",port:443,hostname:"listen.joingiver.ca",origin:"https://joingiver.ca"};
 assert.equal(validateDirectConfig(productionDirect,false,{...privateTLS,port:8443}),false);
 assert.throws(()=>validateDirectConfig({...productionDirect,port:8444},false,{...privateTLS,port:8443}),/Exact canonical/);
 assert.throws(()=>validateDirectConfig(productionDirect,false,{...privateTLS,port:443}),/Exact canonical/);
 assert.throws(()=>validateDirectConfig({...productionDirect,...privateTLS},false,{...privateTLS,port:8443}),/distinct|hostname/);
 console.log("PASS exact production 443 browser/8443 private port and separate hostname certificate configuration (synthetic only)");
 const options=()=>({root:join(root,"worker"),requestKey,storageKey,authority:createWorkerAuthority({url,callbackKey,fixture:true}),fixture:true,monthlyBytes:proxyLimit,directMonthlyBytes:directLimit,direct:{host:"127.0.0.1",port:0,key,cert,origin,hostname:"listen.giver.localhost"}});
 async function start(){worker=await createDurableWorker(options());base=await worker.listen();port=Number(new URL(worker.directOrigin()).port);}
 await assert.rejects(createDurableWorker({...options(),direct:{...options().direct,origin:"https://outside.invalid:4443"}}),/exact local TLS/);
 await start();
 async function privateCall(method,path,body,range=""){
  const res=await fetch(base+path,{method,headers:{...durableHeaders(requestKey,method,path,{capability:jobCapability,length:body?.length??"",range}),...(body?{"content-type":"application/octet-stream"}:{})},...(body?{body}:{})});
  return {status:res.status,body:Buffer.from(await res.arrayBuffer())};
 }
 const path=join(root,"silent.mp3");await exec("ffmpeg",["-nostdin","-v","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t","240","-c:a","libmp3lame","-b:a","48k",path]);const silent=await readFile(path);
 assert.equal((await privateCall("PUT","/v1/jobs/"+objectId,silent)).status,202);
 for(let i=0;i<200;i++){const r=JSON.parse((await privateCall("GET","/v1/jobs/"+objectId)).body);if(r.state==="ready"){receipt=r.receipt;break;}if(r.state==="failed")throw Error("Transcode failed");await delay(100);}
 assert.ok(receipt?.length>MiB);
 function directCall(method,path,{headers={},body,dest=method==="POST"||method==="OPTIONS"?"empty":"audio"}={}){
  return new Promise((resolve,reject)=>{
   const req=httpsRequest({hostname:"127.0.0.1",servername:"listen.giver.localhost",port,path,method,ca:cert,agent:false,headers:{host:"listen.giver.localhost:"+port,origin,"sec-fetch-site":"same-site","sec-fetch-mode":"cors","sec-fetch-dest":dest,...headers,...(body?{"content-type":"application/json","content-length":Buffer.byteLength(body)}:{})}},res=>{
    const parts=[];let finished=false;const finish=complete=>{if(finished)return;finished=true;resolve({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(parts),complete});};res.on("data",x=>parts.push(x));res.on("end",()=>finish(true));res.on("aborted",()=>finish(false));res.on("error",()=>finish(false));});
   req.on("error",reject);req.end(body);
  });
 }
 const createGrant=()=>{const playId=randomUUID(),token=randomBytes(32).toString("hex");grants.set(playId,{token});return {playId,token};};
 const grant=createGrant(),body=JSON.stringify(grant),play="/v1/play/"+grant.playId,boot="/v1/play/bootstrap";
 assert.equal((await directCall("GET","/v1/jobs/"+objectId)).status,404);
 assert.equal((await directCall("GET",play)).status,404);
 assert.equal((await directCall("POST",boot,{body,headers:{origin:"https://evil.invalid"}})).status,404);
 assert.equal((await directCall("POST",boot,{body,headers:{"sec-fetch-site":"cross-site"}})).status,404);
 assert.equal((await directCall("POST",boot,{body,headers:{cookie:"nl_session=secret"}})).status,404);
 const pre=await directCall("OPTIONS",boot,{headers:{"access-control-request-method":"POST","access-control-request-headers":"content-type"}});assert.equal(pre.status,204);assert.equal(pre.headers["access-control-allow-origin"],origin);assert.equal(pre.headers["access-control-allow-credentials"],"true");
 assert.equal((await directCall("OPTIONS",boot,{headers:{"access-control-request-method":"DELETE"}})).status,404);
 const accepted=await directCall("POST",boot,{body});assert.equal(accepted.status,204);assert.equal(accepted.bytes.length,0);assert.match(accepted.headers["set-cookie"][0],/^__Host-giver-podcast-listen=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=3900$/);
 const cookie=accepted.headers["set-cookie"][0].split(";")[0],value=cookie.split("=")[1];
 assert.equal(grants.get(grant.playId).hash,sha(value));assert.equal(JSON.stringify(calls).includes(value),false);
 assert.equal((await directCall("POST",boot,{body,headers:{cookie}})).status,404,"Bootstrap cannot replay");
 const second=createGrant(),reused=await directCall("POST",boot,{body:JSON.stringify(second),headers:{cookie}});assert.equal(reused.status,204);assert.equal(reused.headers["set-cookie"][0],accepted.headers["set-cookie"][0]);assert.equal(grants.get(second.playId).hash,sha(value));
 assert.equal((await directCall("GET",play,{headers:{cookie:cookie+"; nl_csrf=secret"}})).status,404);
 assert.equal((await directCall("GET",play,{headers:{cookie,origin:"https://evil.invalid"}})).status,404);
 const head=await directCall("HEAD",play,{headers:{cookie}});assert.equal(head.status,200);assert.equal(Number(head.headers["content-length"]),receipt.length);assert.equal(head.bytes.length,0);
 const full=await directCall("GET",play,{headers:{cookie}});assert.equal(full.status,200);assert.equal(full.complete,true);assert.equal(full.bytes.length,receipt.length);assert.equal(sha(full.bytes),receipt.sha256);assert.equal(full.headers["access-control-allow-origin"],origin);assert.match(full.headers["cache-control"],/no-store/);
 const suffix=await directCall("GET","/v1/play/"+second.playId,{headers:{cookie,range:"bytes=-17"}});assert.equal(suffix.status,206);assert.deepEqual(suffix.bytes,full.bytes.subarray(-17));
 visible=false;assert.equal((await directCall("GET",play,{headers:{cookie}})).status,404);visible=true;
 online=false;assert.equal((await directCall("GET",play,{headers:{cookie}})).status,404);online=true;
 denyAfterFirst=true;const interrupted=await directCall("GET",play,{headers:{cookie}});assert.equal(interrupted.status,200);assert.equal(interrupted.complete,false);assert.equal(interrupted.bytes.length,MiB);assert.deepEqual(interrupted.bytes,full.bytes.subarray(0,MiB));denyAfterFirst=false;
 const controlPath=join(root,"worker","control.json"),control=async()=>JSON.parse(await readFile(controlPath,"utf8")).body;
 const before=(await control()).directBytes;assert.equal(before,receipt.length+17+MiB);
 await worker.close();worker=null;await start();
 const after=(await control()).directBytes;assert.equal(after,before,"Budget durable across restart");
 assert.equal((await directCall("HEAD",play,{headers:{cookie}})).status,200);
 assert.equal((await directCall("GET",play,{headers:{cookie}})).status,404,"Budget exhaustion denies before bytes");
 assert.equal((await directCall("GET","/v1/play/"+randomUUID(),{headers:{cookie}})).status,404);
 assert.ok(calls.some(c=>c.op==="direct-head"));assert.ok(calls.some(c=>c.op==="direct-range"&&c.start===MiB));
 console.log("PASS: TLS-only exact host/origin/fetch metadata and CORS, one-use bootstrap, host-only opaque cookie scoped independently for two grants, no raw cookie callback, private job endpoint inaccessible, HEAD and range, ciphertext read equality, in-flight revocation stops after authorized 1MiB, persistent direct monthly budget and fail-closed outage.");
 // Atomic concurrency and independent ledgers, without any new real service.
 assert.equal((await control()).bytes,0,"Direct streaming does not consume proxy bytes");
 await worker.close();worker=null;proxyLimit=2;directLimit=before+3;await start();
 const directRace=await Promise.all(Array.from({length:4},()=>directCall("GET",play,{headers:{cookie,range:"bytes=0-0"}})));
 assert.equal(directRace.filter(r=>r.status===206).length,3);assert.equal(directRace.filter(r=>r.status===404).length,1);
 assert.equal((await control()).directBytes,before+3);assert.equal((await control()).bytes,0);
 const privateRace=await Promise.all(Array.from({length:3},()=>privateCall("GET","/v1/objects/"+objectId,undefined,"bytes=0-0")));
 assert.equal(privateRace.filter(r=>r.status===206).length,2);assert.equal(privateRace.filter(r=>r.status===429).length,1);
 assert.equal((await control()).bytes,2);assert.equal((await control()).directBytes,before+3);
 // Both remain exhausted after cold restart, but HEAD is still free on both.
 await worker.close();worker=null;await start();
 assert.equal((await privateCall("GET","/v1/objects/"+objectId,undefined,"bytes=0-0")).status,429);
 assert.equal((await directCall("GET",play,{headers:{cookie,range:"bytes=0-0"}})).status,404);
 assert.equal((await privateCall("HEAD","/v1/objects/"+objectId)).status,200);assert.equal((await directCall("HEAD",play,{headers:{cookie}})).status,200);
 await worker.close();worker=null;
 await assert.rejects(createDurableWorker({...options(),directMonthlyBytes:20*1024*MiB+1}),/Explicit worker configuration/);
 await assert.rejects(createDurableWorker({...options(),directMonthlyBytes:0}),/Explicit worker configuration/);
 // Signed legacy v1 state fixture, simulating a common ledger before direct split.
 const replayPath="/v1/jobs/"+objectId,time=Date.now(),nonce=randomBytes(16).toString("hex"),replay=durableHeaders(requestKey,"GET",replayPath,{capability:jobCapability,time,nonce});
 const saveFixture=async body=>writeFile(controlPath,JSON.stringify({body,signature:createHmac("sha256",storageKey).update(JSON.stringify(["giver-durable-state-v1","control",body])).digest("hex")}),{mode:0o600});
 const legacy={version:1,lastClock:time,month:new Date(time).toISOString().slice(0,7),bytes:7,nonces:[[nonce,time]]};
 await saveFixture(legacy);proxyLimit=7;directLimit=7;await start();
 const migrated=await control();assert.equal(migrated.version,2);assert.equal(migrated.bytes,7);assert.equal(migrated.directBytes,7);assert.equal(migrated.lastClock,time);assert.deepEqual(migrated.nonces,legacy.nonces);
 assert.equal((await fetch(base+replayPath,{headers:replay})).status,401,"Migrating an old signed ledger must preserve nonce replay rejection");
 assert.equal((await privateCall("GET","/v1/objects/"+objectId,undefined,"bytes=0-0")).status,429);
 assert.equal((await directCall("GET",play,{headers:{cookie,range:"bytes=0-0"}})).status,404);
 // UTC month rollover resets both counters only through a valid new durable operation.
 await worker.close();worker=null;
 const now=new Date(),previous=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)-1000);
 await saveFixture({version:2,lastClock:previous.getTime(),month:previous.toISOString().slice(0,7),bytes:7,directBytes:7,nonces:[[randomBytes(16).toString("hex"),previous.getTime()]]});await start();
 assert.equal((await control()).bytes,7);assert.equal((await control()).directBytes,7);
 assert.equal((await directCall("GET",play,{headers:{cookie,range:"bytes=0-0"}})).status,206);
 assert.equal((await privateCall("GET","/v1/objects/"+objectId,undefined,"bytes=0-0")).status,206);
 const rolled=await control();assert.equal(rolled.month,new Date().toISOString().slice(0,7));assert.equal(rolled.bytes,1);assert.equal(rolled.directBytes,1);
 // Simulated signed future clock detects rollback and refuses all bytes, no reset.
 await worker.close();worker=null;
 const future=Date.now()+60_000,clockState={...rolled,lastClock:future,month:new Date(future).toISOString().slice(0,7)};await saveFixture(clockState);await start();
 assert.equal((await privateCall("GET","/v1/objects/"+objectId,undefined,"bytes=0-0")).status,401);
 assert.equal((await directCall("GET",play,{headers:{cookie,range:"bytes=0-0"}})).status,404);
 assert.deepEqual(await control(),clockState);
 console.log("PASS: atomic independent direct/proxy budgets, durable exhaustion, zero-cost HEAD, capped config, authenticated legacy migration with nonce replay retained, UTC rollover for both counters and fail-closed backward clock.");
}finally{await worker?.close();await new Promise(r=>callback.close(r));await rm(root,{recursive:true,force:true});}
