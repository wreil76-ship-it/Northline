// Synthetic two-server worker protocol and crash/restart proof. No live Giv'er or external host.
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash, createHmac } from "node:crypto";
import { createServer } from "node:http";
import { execFile, fork } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { createDurableWorker, createWorkerAuthority, durableHeaders, LIMITS } from "./durable.mjs";
const exec=promisify(execFile), sleep=ms=>new Promise(r=>setTimeout(r,ms));
if(process.argv.includes("--child")){
 process.once("message",async opts=>{try{const worker=await createDurableWorker({root:opts.root,requestKey:Buffer.from(opts.requestKey,"hex"),storageKey:Buffer.from(opts.storageKey,"hex"),authority:createWorkerAuthority({url:opts.callback,callbackKey:Buffer.from(opts.callbackKey,"hex"),fixture:true}),fixture:true});process.send({base:await worker.listen()});}catch{process.send({failed:true});}});
}else{
 const tmp=await mkdtemp(join(tmpdir(),"giver-worker-durable-")),root=join(tmp,"state"),key=randomBytes(32),storage=randomBytes(32),callbackKey=randomBytes(32),cap=randomBytes(32).toString("hex"),id=randomUUID();
 let visible=true,online=true,purge=false,cleanup=true,processAllowed=true,callbackCalls=[],child,worker=null;
 const callback=createServer(async(req,res)=>{try{
  const chunks=[];for await(const b of req)chunks.push(b);const body=Buffer.concat(chunks),time=req.headers["x-giver-worker-time"],nonce=req.headers["x-giver-worker-nonce"];
  const digest=createHash("sha256").update(body).digest("hex"),expected=createHmac("sha256",callbackKey).update(JSON.stringify(["POST","/api/internal/podcast-worker/admission",time,nonce,digest])).digest("hex");
  assert.equal(req.method,"POST");assert.equal(req.url,"/api/internal/podcast-worker/admission");assert.equal(req.headers["x-giver-worker-auth"],expected);assert.ok(/^[a-f0-9]{32}$/.test(nonce));assert.ok(Math.abs(Date.now()-Number(time))<30_000);assert.equal(req.headers.cookie,undefined);assert.equal(req.headers.authorization,undefined);
  const scope=JSON.parse(body);assert.ok(/^[a-f0-9]{64}$/.test(scope.capability));assert.ok(Object.keys(scope).every(k=>["op","id","capability","range","length","durationMs","sha256"].includes(k)));
  callbackCalls.push(scope);
  if(scope.op==="process"&&!processAllowed){/* simulate in-flight canonical decision interrupted by crash */setTimeout(()=>{res.writeHead(503);res.end();},3000).unref();return;}
  if(!online){res.writeHead(503);res.end();return;}
  const allowed=scope.op==="purge"?purge:["recover-interrupted","cleanup-committed"].includes(scope.op)?cleanup:["head","range"].includes(scope.op)?visible:true;
  const reply=Buffer.from(JSON.stringify({allowed}));res.writeHead(200,{"content-type":"application/json","content-length":reply.length});res.end(reply);
 }catch{res.writeHead(403);res.end();}});
 await new Promise(r=>callback.listen(0,"127.0.0.1",r));const callbackURL="http://127.0.0.1:"+callback.address().port+"/api/internal/podcast-worker/admission";
 const options=(r=root)=>({root:r,requestKey:key,storageKey:storage,authority:createWorkerAuthority({url:callbackURL,callbackKey,fixture:true}),fixture:true,monthlyBytes:16000});
 async function start(r=root){worker=await createDurableWorker(options(r));return worker.listen();}
 async function call(base,method,path,{body,range="",headers,capability=cap}={}){
  const signed=headers??durableHeaders(key,method,path,{length:body?.length??"",range,capability});
  const res=await fetch(base+path,{method,headers:{...signed,...(body?{"content-type":"application/octet-stream"}:{})},...(body?{body}:{})});
  return {status:res.status,headers:res.headers,bytes:Buffer.from(await res.arrayBuffer())};
 }
 async function ready(base,id){for(let i=0;i<200;i++){const r=await call(base,"GET","/v1/jobs/"+id);assert.equal(r.status,200);const j=JSON.parse(r.bytes);if(j.state==="ready")return j.receipt;if(j.state==="failed")throw Error("Transcode failed");await sleep(100);}throw Error("Transcode timed out");}
 const wav=join(tmp,"silence.mp3");
 try{
  await exec("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t","2","-c:a","libmp3lame","-b:a","24k","-threads","1","-y",wav]);
  const audio=await readFile(wav),base=await start(),jobs="/v1/jobs/"+id,object="/v1/objects/"+id;
  assert.equal((await call(base,"PUT",jobs,{body:audio})).status,202);
  const receipt=await ready(base,id);
  assert.equal(receipt.version,1);assert.ok(receipt.length>0);
  assert.ok(callbackCalls.some(s=>s.op==="commit"&&s.durationMs===receipt.durationMs&&s.sha256===receipt.sha256));
  assert.equal((await call(base,"HEAD",object)).status,200);
  const replay=durableHeaders(key,"GET",object,{range:"bytes=0-15",capability:cap});
  assert.equal((await call(base,"GET",object,{headers:replay})).status,206);
  const tracked=JSON.parse(await readFile(join(root,"jobs",id+".json"),"utf8"));
  assert.equal(JSON.stringify(tracked).includes(cap),false,"Raw capability leaked to job file");
  assert.deepEqual(await readdir(join(root,"scratch")),[]);
  assert.equal((await call(base,"DELETE",object)).status,404);
  const bytes=await readFile(join(root,"objects",id,"blob"));assert.ok(bytes.length>receipt.length);
  await worker.close();worker=null;
  const again=await start();
  assert.equal((await call(again,"GET",object,{headers:replay})).status,401,"Replay state must survive restart");
  const stored=await ready(again,id);assert.deepEqual(stored,receipt);await assert.rejects(createDurableWorker(options()),/lock unavailable/);
  visible=false;assert.equal((await call(again,"GET",object,{range:"bytes=0-15"})).status,404);
  visible=true;online=false;assert.equal((await call(again,"HEAD",object)).status,404);
  online=true;const playable=await call(again,"GET",object,{range:"bytes=0-"+(receipt.length-1)});
  assert.equal(playable.status,206);assert.equal(createHash("sha256").update(playable.bytes).digest("hex"),receipt.sha256);assert.equal(playable.headers.get("x-giver-worker-range-sha256"),receipt.sha256);await worker.close();worker=null;const budgetRestart=await start();assert.equal((await call(budgetRestart,"GET",object,{range:"bytes=0-"+(receipt.length-1)})).status,429,"Monthly admission budget persisted through restart");
  purge=true;const del=await call(budgetRestart,"DELETE",object);assert.equal(del.status,200);const tombstone=JSON.parse(del.bytes);assert.deepEqual(Object.keys(tombstone).sort(),["id","receipt","state"]);assert.equal(tombstone.id,id);assert.equal(tombstone.state,"purged");assert.match(tombstone.receipt,/^[a-f0-9]{64}$/);
  assert.equal((await stat(join(root,"objects",id)).catch(e=>e.code)),"ENOENT");
  await worker.close();worker=null;
  const last=await start();assert.equal((await call(last,"GET",object,{range:"bytes=0-15"})).status,404);
  assert.deepEqual(JSON.parse((await call(last,"DELETE",object)).bytes),tombstone);
  purge=false;assert.equal((await call(last,"DELETE",object)).status,404,"No stale purge authorization");
  assert.equal((await call(last,"PUT",jobs,{body:audio})).status,409,"Purged IDs never reused");
  await worker.close();worker=null;
  console.log("PASS: real signed two-server callback, durable manifest/receipt and nonce state, current authority/outage, lawful purge and stable tombstone across restart.");
  // Separate crash test: kill worker during an in-flight process authorization. A denied
  // interrupted-cleanup decision preserves private staging; recovery never starts encoding.
  const crashRoot=join(tmp,"crash"),crashId=randomUUID(),crashJob="/v1/jobs/"+crashId,crashObject="/v1/objects/"+crashId;
  processAllowed=false;cleanup=false;purge=false;
  child=fork(new URL(import.meta.url),["--child"],{stdio:["ignore","ignore","ignore","ipc"]});
  const childBase=await new Promise((resolve,reject)=>{child.once("message",m=>m.base?resolve(m.base):reject(Error("Child worker failed")));child.once("exit",()=>reject(Error("Child worker exited")));child.send({root:crashRoot,requestKey:key.toString("hex"),storageKey:storage.toString("hex"),callbackKey:callbackKey.toString("hex"),callback:callbackURL});});
  assert.equal((await call(childBase,"PUT",crashJob,{body:audio})).status,202);
  for(let i=0;i<20&&!callbackCalls.some(s=>s.id===crashId&&s.op==="process");i++)await sleep(25);
  const exited=new Promise(r=>child.once("exit",r));child.kill("SIGKILL");await exited;child=null;await sleep(100);
  processAllowed=true;
  const recovered=await start(crashRoot);
  const failed=await call(recovered,"GET",crashJob);assert.equal(failed.status,200);assert.equal(JSON.parse(failed.bytes).state,"failed");
  assert.equal((await stat(join(crashRoot,"scratch",crashId,"source"))).isFile(),true,"Denied cleanup must preserve private staging");
  assert.equal((await call(recovered,"DELETE",crashObject)).status,404);
  assert.equal((await call(recovered,"GET",crashObject,{range:"bytes=0-15"})).status,404);
  purge=true;assert.equal((await call(recovered,"DELETE",crashObject)).status,200);
  assert.equal((await stat(join(crashRoot,"scratch",crashId)).catch(e=>e.code)),"ENOENT");
  console.log("PASS: abrupt worker crash releases kernel lock; interrupted job failed closed, denied cleanup retained private stage, only fresh exact purge removes it.");
 }finally{if(child){child.kill("SIGKILL");await sleep(100);}await worker?.close();await new Promise(r=>callback.close(r));await rm(tmp,{recursive:true,force:true});}
}

