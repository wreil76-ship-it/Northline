// Exercises the prototype's actual loopback request entry point, never Giv'er production.
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createPrototypeWorker, fixtureHeaders, LIMITS } from "./prototype.mjs";
const execute=promisify(execFile),root=await mkdtemp(join(tmpdir(),"giver-podcast-proof-")),storage=join(root,"state"),key=randomBytes(32),enc=randomBytes(32);
const id=randomUUID(),longId=randomUUID(),noAuthority=randomUUID(),calls=[];
let visible=true,available=true,canPurge=false,denyAfterRead=false,readChecks=0,uploadAllowed=true,pausedJob=null,releaseProcess=null;
const queueA=randomUUID(),queueB=randomUUID(),queueC=randomUUID();
const worker=await createPrototypeWorker({root:storage,requestKey:key,storageKey:enc,monthlyBytes:2*LIMITS.range,authority:async scope=>{
 calls.push(scope);if(!available)throw new Error("Synthetic canonical authority unavailable");
 if(scope.op==="purge")return canPurge;
 if(scope.op==="process"&&scope.id===pausedJob)await new Promise(resolve=>{releaseProcess=resolve;});
 if(scope.op==="head"||scope.op==="range"){if(denyAfterRead&&scope.op==="range"&&++readChecks>=2)return false;return visible;}
 if(scope.id===noAuthority||!uploadAllowed)return false;
 return true;
}});
const base=await worker.listen(),delay=ms=>new Promise(r=>setTimeout(r,ms));
const path=(kind,id)=>"/v1/"+kind+"/"+id;
async function request(method,p,{body,range="",headers={},signed=true,authHeader}={}){
 const own=fixtureHeaders(key,method,p,{length:body?.length??"",range});const h={...(signed?own:{}),...(body?{"content-type":"application/octet-stream"}:{}),...(range?{range}:{}),...headers};
 if(authHeader)h["x-giver-worker-auth"]=authHeader;
 const res=await fetch(base+p,{method,headers:h,...(body?{body}: {})});return {res,bytes:Buffer.from(await res.arrayBuffer())};
}
async function waitReady(id,deadline=120000){
 const until=Date.now()+deadline;while(Date.now()<until){const {res,bytes}=await request("GET",path("jobs",id));assert.equal(res.status,200);const data=JSON.parse(bytes);if(data.state==="ready")return data.receipt;if(data.state==="failed")throw Error("Synthetic transcode failed");await delay(100);}
 throw Error("Synthetic transcode timed out");
}
async function silence(file,duration){
 await execute("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t",String(duration),"-c:a","libmp3lame","-b:a","24k","-threads","1","-id3v2_version","0","-write_id3v1","0","-y",file],{timeout:180000,maxBuffer:65536});return readFile(file);
}
try{
 const sample=await silence(join(root,"silence.mp3"),2);
 assert.equal((await request("PUT",path("jobs",id),{body:sample,signed:false})).res.status,401);
 assert.equal((await request("PUT",path("jobs",noAuthority),{body:sample})).res.status,403);
 assert.equal((await request("PUT",path("jobs",id),{body:sample})).res.status,202);
 const receipt=await waitReady(id);assert.ok(receipt.durationMs>=1900&&receipt.durationMs<=2200);
 assert.ok(receipt.length>0&&receipt.length<LIMITS.output);
 assert.deepEqual(await readdir(join(storage,"scratch")),[]);
 const {res:head}=await request("HEAD",path("objects",id));assert.equal(head.status,200);assert.equal(Number(head.headers.get("content-length")),receipt.length);
 for(const r of ["","bytes=0-","bytes=-5","bytes=0-4,6-7","bytes=00-3","bytes=0-999999999","bytes=3-1"]){
  assert.equal((await request("GET",path("objects",id),{range:r})).res.status,416,r);
 }
 const whole=await request("GET",path("objects",id),{range:"bytes=0-"+(receipt.length-1)});
 assert.equal(whole.res.status,206);assert.equal(whole.res.headers.get("content-range"),"bytes 0-"+(receipt.length-1)+"/"+receipt.length);
 assert.equal(whole.res.headers.get("cache-control"),"private, no-store, no-transform");
 assert.equal(createHash("sha256").update(whole.bytes).digest("hex"),receipt.sha256);
 const ciphertext=await readFile(join(storage,"objects",id,"blob"));assert.ok(ciphertext.length>whole.bytes.length);assert.equal(ciphertext.includes(whole.bytes.subarray(0,128)),false);
 assert.deepEqual(await readdir(join(storage,"objects",id)),["blob","manifest.json"]);
 const replayPath=path("objects",id),replay=fixtureHeaders(key,"GET",replayPath,{range:"bytes=0-15"});
 assert.equal((await fetch(base+replayPath,{headers:replay})).status,206);
 assert.equal((await fetch(base+replayPath,{headers:replay})).status,401);
 const changedHeaders={...fixtureHeaders(key,"GET",replayPath,{range:"bytes=0-15"}),range:"bytes=0-31"};
 assert.equal((await fetch(base+replayPath,{headers:changedHeaders})).status,401);
 visible=false;assert.equal((await request("GET",path("objects",id),{range:"bytes=0-15"})).res.status,404);assert.equal((await request("HEAD",path("objects",id))).res.status,404);
 visible=true;available=false;assert.equal((await request("GET",path("objects",id),{range:"bytes=0-15"})).res.status,404);
 available=true;denyAfterRead=true;readChecks=0;assert.equal((await request("GET",path("objects",id),{range:"bytes=0-15"})).res.status,404);assert.equal(readChecks,2);denyAfterRead=false;
 assert.equal((await request("DELETE",path("objects",id))).res.status,404,"Protected evidence must not be erased without explicit authority");
 assert.equal(await stat(join(storage,"objects",id,"blob")).then(x=>x.isFile()),true);
 // Corruption cannot be mistaken for valid playable audio.
 const damaged=Buffer.from(ciphertext);damaged[20]^=1;await writeFile(join(storage,"objects",id,"blob"),damaged);
 assert.equal((await request("GET",path("objects",id),{range:"bytes=0-15"})).res.status,503);
 canPurge=true;assert.equal((await request("DELETE",path("objects",id))).res.status,204);
 assert.equal((await request("GET",path("objects",id),{range:"bytes=0-15"})).res.status,404);
 assert.deepEqual(await readdir(join(storage,"objects")),[]);
 console.log("PASS: authenticated upload/status, AES-GCM range integrity, exact range/replay checks, current visibility & authority outage, revocation between checks, protected purge and authorized deletion.");
 // One processing slot, one waiting slot, no unbounded queue.
 pausedJob=queueA;
 assert.equal((await request("PUT",path("jobs",queueA),{body:sample})).res.status,202);
 assert.equal((await request("PUT",path("jobs",queueB),{body:sample})).res.status,202);
 assert.equal((await request("PUT",path("jobs",queueC),{body:sample})).res.status,409);
 assert.equal(typeof releaseProcess,"function");releaseProcess();pausedJob=null;
 await waitReady(queueA);await waitReady(queueB);
 assert.equal((await request("DELETE",path("objects",queueA))).res.status,204);
 assert.equal((await request("DELETE",path("objects",queueB))).res.status,204);
 console.log("PASS: one active, one queued, third job rejected.");
 // The hour-long fixture is synthetic silence, in a compressed input suitable for the hard cap.
 const long=await silence(join(root,"hour-silence.mp3"),3600);
 assert.ok(long.length<LIMITS.input);
 assert.equal((await request("PUT",path("jobs",longId),{body:long})).res.status,202);
 const longReceipt=await waitReady(longId,650000);
 assert.ok(longReceipt.durationMs>=3_599_700&&longReceipt.durationMs<=3_600_100);
 assert.ok(longReceipt.length>20*1024*1024&&longReceipt.length<LIMITS.output);
 const edge=await request("GET",path("objects",longId),{range:"bytes=65530-65550"});
 assert.equal(edge.res.status,206);assert.equal(edge.bytes.length,21);
 const big=await request("GET",path("objects",longId),{range:"bytes=0-"+(LIMITS.range-1)});
 assert.equal(big.res.status,206);assert.equal(big.bytes.length,LIMITS.range);
 assert.equal((await request("GET",path("objects",longId),{range:"bytes=0-"+(LIMITS.range-1)})).res.status,429,"aggregate monthly budget counts reserved bytes, including failed retrievals");
 assert.equal((await request("DELETE",path("objects",longId))).res.status,204);
 assert.deepEqual(await readdir(join(storage,"objects")),[]);
 console.log("PASS: 60-minute original silence fixture, bounded one-worker transcode, encrypted cross-chunk read and conservative aggregate byte ceiling.");
}finally{await worker.close();await rm(root,{recursive:true,force:true});key.fill(0);enc.fill(0);}
