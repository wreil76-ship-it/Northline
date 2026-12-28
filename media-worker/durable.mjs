// Draft durable media worker. Explicit fixture or mutually authenticated TLS only.
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer as createHttpsServer, request as httpsRequest } from "node:https";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual, X509Certificate } from "node:crypto";
import { createReadStream, constants } from "node:fs";
import { chmod, mkdir, open, readFile, readdir, rename, rm, stat, lstat, statfs } from "node:fs/promises";
import { join, dirname } from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import {createDirectListener,validateDirectConfig} from "./direct.mjs";
const exec=promisify(execFile), MiB=1024*1024, chunkSize=64*1024, wrapper=28;
export const LIMITS=Object.freeze({input:40*MiB,output:24*MiB,seconds:3600,objects:12,storage:288*MiB,range:MiB,monthly:1024*MiB,directMonthlyDefault:1024*MiB,directMonthlyMax:20*1024*MiB,queue:1,free:1024*MiB,ram:256*MiB});
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const FORMATS="mp3,wav,mov,flac,ogg",CODECS=new Set(["mp3","aac","flac","opus","vorbis","pcm_s16le","pcm_s24le","pcm_s32le","pcm_f32le","pcm_u8"]);
const error=(status,message)=>Object.assign(new Error(message),{status});
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const mac=(key,text)=>createHmac("sha256",key).update(text).digest("hex");
function same(a,b) {return typeof a==="string"&&/^[a-f0-9]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));}
function canonical(method,path,time,nonce,length,range,capability) {return JSON.stringify([method,path,time,nonce,length,range,capability]);}
export function durableHeaders(key,method,path,{length="",range="",time=Date.now(),nonce=randomBytes(16).toString("hex"),capability}={}) {
 const t=String(time),len=String(length);
 return {"x-giver-worker-time":t,"x-giver-worker-nonce":nonce,"x-giver-worker-auth":mac(key,canonical(method,path,t,nonce,len,range,capability)),"x-giver-worker-capability":capability,...(len?{"content-length":len}:{}),...(range?{range}:{})};
}
function checkedKey(key,label){if(!Buffer.isBuffer(key)||key.length!==32)throw new Error(label+" needs exactly 32 bytes");return Buffer.from(key);}
function objectKey(key,id){return createHmac("sha256",key).update("giver-podcast-blob-v1:"+id).digest();}
function aad(id,index,length){return Buffer.from(JSON.stringify(["giver-podcast-chunk-v1",id,index,length]));}
function docSignature(key,id,body){return mac(key,"giver-podcast-manifest-v1:"+id+":"+JSON.stringify(body));}
async function syncDir(dir){const fd=await open(dir,"r");try{await fd.sync();}finally{await fd.close();}}
async function atomicJson(file,value){const tmp=file+".new-"+randomBytes(8).toString("hex");try{const f=await open(tmp,"wx",0o600);try{await f.writeFile(JSON.stringify(value));await f.sync();}finally{await f.close();}await rename(tmp,file);await syncDir(dirname(file));}finally{await rm(tmp,{force:true});}}
async function freeBytes(dir){const s=await statfs(dir);return Number(s.bavail)*Number(s.bsize);}
async function availableMemory(){try{const info=await readFile("/proc/meminfo","utf8"),row=/^MemAvailable:\s+(\d+) kB$/m.exec(info);if(!row)return 0;let free=Number(row[1])*1024;
 for(const [maxPath,usedPath] of [["/sys/fs/cgroup/memory.max","/sys/fs/cgroup/memory.current"],["/sys/fs/cgroup/memory/memory.limit_in_bytes","/sys/fs/cgroup/memory/memory.usage_in_bytes"]]){try{const [limit,used]=await Promise.all([readFile(maxPath,"utf8"),readFile(usedPath,"utf8")]);if(limit.trim()!=="max"){const a=Number(limit),b=Number(used);if(!Number.isFinite(a)||!Number.isFinite(b))return 0;free=Math.min(free,Math.max(0,a-b));}}catch(e){if(e.code!=="ENOENT")return 0;}}
 return Number.isFinite(free)?free:0;}catch{return 0;}}
async function run(binary,args,cwd,signal,timeout){return exec(binary,args,{cwd,env:{PATH:"/usr/bin:/bin",LANG:"C",HOME:cwd},timeout,signal,killSignal:"SIGKILL",maxBuffer:65536});}
async function probe(path,cwd,signal){const {stdout}=await run("ffprobe",["-v","error","-max_alloc","67108864","-protocol_whitelist","file","-format_whitelist",FORMATS,"-show_entries","stream=index,codec_type,codec_name,sample_rate,channels:format=duration","-of","json",path],cwd,signal,10_000);return JSON.parse(stdout);}
async function transcode(input,output,dir,signal){
 const raw=await probe(input,dir,signal),s=raw.streams?.[0],duration=Number(raw.format?.duration);
 if(raw.streams?.length!==1||s?.codec_type!=="audio"||!CODECS.has(s.codec_name)||!Number.isInteger(s.index)||!Number.isFinite(duration)||duration<0.1||duration>LIMITS.seconds+0.1||Number(s.sample_rate)<8000||Number(s.sample_rate)>96000||!Number.isFinite(Number(s.sample_rate))||!Number.isInteger(s.channels)||s.channels<1||s.channels>2)throw error(400,"Unsupported or oversized recording");
 await run("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-xerror","-max_alloc","67108864","-protocol_whitelist","file","-format_whitelist",FORMATS,"-threads","1","-i",input,"-map","0:"+s.index,"-vn","-sn","-dn","-map_metadata","-1","-map_metadata:s","-1","-map_chapters","-1","-filter_threads","1","-ac","1","-ar","24000","-c:a","libmp3lame","-b:a","48k","-threads","1","-id3v2_version","0","-write_id3v1","0","-t",String(LIMITS.seconds),"-fs",String(LIMITS.output),"-f","mp3",output],dir,signal,600_000);
 const checked=await probe(output,dir,signal),seconds=Number(checked.format?.duration),n=(await stat(output)).size;
 if(checked.streams?.length!==1||checked.streams[0].codec_name!=="mp3"||!Number.isFinite(seconds)||seconds<Math.max(.1,duration-.35)||seconds>LIMITS.seconds+.1||n<1||n>LIMITS.output)throw error(422,"Recording could not be completely encoded");
 return {length:n,durationMs:Math.round(seconds*1000)};
}
async function seal(source,folder,id,key,description){
 const k=objectKey(key,id),out=await open(join(folder,"blob"),"wx",0o600),hash=createHash("sha256");
 let index=0,seen=0,carry=Buffer.alloc(0);
 async function write(clear){const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",k,nonce);cipher.setAAD(aad(id,index,clear.length));const data=Buffer.concat([cipher.update(clear),cipher.final()]);await out.writeFile(Buffer.concat([nonce,data,cipher.getAuthTag()]));hash.update(clear);seen+=clear.length;index++;}
 try{for await(const block of createReadStream(source,{highWaterMark:chunkSize})){carry=Buffer.concat([carry,block]);while(carry.length>=chunkSize){await write(carry.subarray(0,chunkSize));carry=carry.subarray(chunkSize);}}if(carry.length)await write(carry);await out.sync();}finally{await out.close();k.fill(0);}
 if(seen!==description.length)throw new Error("Length mismatch");
 const body={version:1,...description,sha256:hash.digest("hex")};
 await atomicJson(join(folder,"manifest.json"),{body,signature:docSignature(key,id,body)});return body;
}
async function readManifest(folder,id,key){const {body,signature}=JSON.parse(await readFile(join(folder,"manifest.json"),"utf8"));if(!body||body.version!==1||!same(signature,docSignature(key,id,body))||!Number.isSafeInteger(body.length)||body.length<1||body.length>LIMITS.output||!Number.isSafeInteger(body.durationMs)||body.durationMs<100||body.durationMs>3_600_100||!/^[a-f0-9]{64}$/.test(body.sha256))throw new Error("Invalid sealed manifest");if((await stat(join(folder,"blob"))).size!==body.length+Math.ceil(body.length/chunkSize)*wrapper)throw new Error("Invalid sealed length");return body;}
async function readRange(folder,id,key,meta,start,end){
 const file=await open(join(folder,"blob"),constants.O_RDONLY|constants.O_NOFOLLOW),k=objectKey(key,id),parts=[];
 try{for(let i=Math.floor(start/chunkSize);i<=Math.floor(end/chunkSize);i++){const offset=i*chunkSize,n=Math.min(chunkSize,meta.length-offset),piece=Buffer.alloc(n+wrapper);
 const {bytesRead}=await file.read(piece,0,piece.length,i*(chunkSize+wrapper));if(bytesRead!==piece.length)throw new Error("Truncated chunk");
 const decipher=createDecipheriv("aes-256-gcm",k,piece.subarray(0,12));decipher.setAAD(aad(id,i,n));decipher.setAuthTag(piece.subarray(12+n));const clear=Buffer.concat([decipher.update(piece.subarray(12,12+n)),decipher.final()]);
 parts.push(clear.subarray(Math.max(0,start-offset),Math.min(n,end-offset+1)));}
 return Buffer.concat(parts);}finally{await file.close();k.fill(0);}
}
function strictRange(header,length){if(typeof header!=="string")return null;const m=/^bytes=(0|[1-9]\d*)-(0|[1-9]\d*)$/.exec(header);if(!m)return null;const start=Number(m[1]),end=Number(m[2]);return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<=end&&end<length&&end-start+1<=LIMITS.range?{start,end}:null;}
function noStore(res,status,body=null,extra={}){res.writeHead(status,{"cache-control":"private, no-store, no-transform","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin","x-robots-tag":"noindex, nofollow",...extra});res.end(body);}
function json(res,status,value){const body=Buffer.from(JSON.stringify(value));noStore(res,status,body,{"content-type":"application/json","content-length":body.length});}
function ownHeader(req,name){const v=req.headers[name];if(Array.isArray(v))throw error(400,"Invalid header");return v??"";}

const CAP=/^[a-f0-9]{64}$/, NONCE=/^[a-f0-9]{32}$/, CALLBACK="/api/internal/podcast-worker/admission";
const authorities=new WeakMap(), JOB_STATES=new Set(["receiving","queued","processing","committing","ready","failed","purging","purged"]);
const MAX_RECORDS=4096;
function stateMac(key,domain,body){return mac(key,JSON.stringify(["giver-durable-state-v1",domain,body]));}
async function writeSigned(path,key,domain,body){await atomicJson(path,{body,signature:stateMac(key,domain,body)});}
async function readSigned(path,key,domain){const {body,signature}=JSON.parse(await readFile(path,"utf8"));if(!body||!same(signature,stateMac(key,domain,body)))throw new Error("Stored state integrity failure");return body;}
function capKey(key,id){return createHmac("sha256",key).update("giver-worker-capability-v1:"+id).digest();}
function protectCapability(key,id,cap){const k=capKey(key,id),nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",k,nonce);try{cipher.setAAD(Buffer.from(id));return Buffer.concat([nonce,cipher.update(Buffer.from(cap,"hex")),cipher.final(),cipher.getAuthTag()]).toString("hex");}finally{k.fill(0);}}
function openCapability(key,id,encoded){if(typeof encoded!=="string"||!/^[a-f0-9]{120}$/.test(encoded))throw Error("Invalid stored capability");const k=capKey(key,id),b=Buffer.from(encoded,"hex"),d=createDecipheriv("aes-256-gcm",k,b.subarray(0,12));try{d.setAAD(Buffer.from(id));d.setAuthTag(b.subarray(44));return Buffer.concat([d.update(b.subarray(12,44)),d.final()]).toString("hex");}finally{k.fill(0);}}
function receiptOK(r){return r&&r.version===1&&Number.isSafeInteger(r.length)&&r.length>0&&r.length<=LIMITS.output&&Number.isSafeInteger(r.durationMs)&&r.durationMs>=100&&r.durationMs<=3_600_100&&CAP.test(r.sha256);}
function sameReceipt(a,b){return receiptOK(a)&&receiptOK(b)&&a.version===b.version&&a.length===b.length&&a.durationMs===b.durationMs&&a.sha256===b.sha256;}
function validJob(j,id){return j?.version===1&&j.id===id&&JOB_STATES.has(j.state)&&Number.isSafeInteger(j.length)&&j.length>=0&&j.length<=LIMITS.input&&
 (j.state==="purged"?CAP.test(j.purgeReceipt)&&j.capability===undefined: j.state==="purging"?j.purgeReceipt===undefined:typeof j.capability==="string")&&
 (["ready","committing"].includes(j.state)?receiptOK(j.receipt):true);}
async function present(path){try{await lstat(path);return true;}catch(e){if(e.code==="ENOENT")return false;throw e;}}
async function privateDir(path){await mkdir(path,{recursive:true,mode:0o700});const s=await lstat(path);if(!s.isDirectory()||s.isSymbolicLink())throw Error("Invalid worker private directory");await chmod(path,0o700);}
async function acquireLock(path,onLost){
 // Linux flock is kernel-owned and is released on crash. No PID file guessing.
 const child=spawn("flock",["-n",path,"sh","-c","printf 'READY\\n'; cat >/dev/null"],{stdio:["pipe","pipe","ignore"],env:{PATH:"/usr/bin:/bin",LANG:"C"}});
 await new Promise((resolve,reject)=>{let output="",settled=false;const finish=e=>{if(settled)return;settled=true;clearTimeout(timer);e?reject(e):resolve();};const timer=setTimeout(()=>{child.kill();finish(Error("Worker lock unavailable"));},3000);child.once("error",()=>finish(Error("Worker lock unavailable")));child.once("exit",()=>finish(Error("Worker lock unavailable")));child.stdout.on("data",data=>{output+=data;if(output.includes("READY\n"))finish();});});
 let closing=false;child.once("exit",()=>{if(!closing)onLost();});
 return async()=>{closing=true;if(child.exitCode!==null)return;await new Promise(resolve=>{child.once("exit",resolve);child.stdin.end();});};
}
export function createWorkerAuthority({url,callbackKey,tls,fixture=false}){
 const target=new URL(url),loopback=target.hostname==="127.0.0.1"&&target.port!=="",local=fixture===true&&target.protocol==="http:"&&loopback,tlsFixture=fixture==="mtls"&&target.protocol==="https:"&&loopback,hmacTlsFixture=fixture==="https-hmac"&&target.protocol==="https:"&&loopback;
 if(target.pathname!==CALLBACK||target.search||target.hash||target.username||target.password||!local&&!tlsFixture&&!hmacTlsFixture&&(fixture!==false||target.href!=="https://joingiver.ca"+CALLBACK))throw Error("Exact canonical authority endpoint required");
 if(tlsFixture&&(!tls?.key||!tls?.cert||!tls?.ca))throw Error("Fixture authority mutual TLS required");
 // Production Fly HTTPS terminates at the provider. Use verified server TLS and
 // a separate exact, nonce-bound HMAC for worker identity. Never claim mTLS here.
 if(!local&&!tlsFixture&&(tls?.key||tls?.cert))throw Error("Canonical HTTPS callback uses scoped HMAC, not client certificate authentication");
 if(hmacTlsFixture&&!tls?.ca)throw Error("Fixture authority CA required");
 const key=checkedKey(callbackKey,"Authority callback key");
 const tlsCopy=local?null:tlsFixture?{key:Buffer.from(tls.key),cert:Buffer.from(tls.cert),ca:Buffer.from(tls.ca)}:tls?.ca?{ca:Buffer.from(tls.ca)}:{};
 const authority=scope=>new Promise(resolve=>{
  const body=Buffer.from(JSON.stringify(scope)),time=String(Date.now()),nonce=randomBytes(16).toString("hex");
  const headers={"content-type":"application/json","content-length":String(body.length),"x-giver-worker-time":time,"x-giver-worker-nonce":nonce,"x-giver-worker-auth":mac(key,JSON.stringify(["POST",CALLBACK,time,nonce,sha(body)]))};
  let finished=false;const finish=value=>{if(finished)return;finished=true;clearTimeout(deadline);resolve(value===true||scope.op==="direct-open"&&value&&typeof value==="object"?value:false);};
  const req=(local?httpRequest:httpsRequest)(target,{method:"POST",headers,agent:false,...(!local?{...tlsCopy,rejectUnauthorized:true,minVersion:"TLSv1.2"}:{})},res=>{
   if(res.statusCode!==200||res.headers["content-encoding"]){res.destroy();finish(false);return;}let size=0,parts=[];
   res.on("data",part=>{size+=part.length;if(size>1024){res.destroy();finish(false);}else parts.push(part);});res.on("error",()=>finish(false));res.on("end",()=>{try{const data=JSON.parse(Buffer.concat(parts).toString("utf8"));finish(scope.op==="direct-open"&&data?.allowed===true?data:Object.keys(data).length===1&&data.allowed===true);}catch{finish(false);}});
  });
  const deadline=setTimeout(()=>{req.destroy();finish(false);},3000);deadline.unref();req.on("error",()=>finish(false));req.end(body);
 });
 authorities.set(authority,{local:local||tlsFixture||hmacTlsFixture,tlsFixture,key,dispose:()=>{key.fill(0);tlsCopy?.key?.fill(0);}});return authority;
}
export function verifyProductionPrivateTLS(tls){
 if(!tls||![443,8443].includes(tls.port)||!new X509Certificate(tls.cert).checkHost("podcast-media.joingiver.ca",{wildcards:false,subject:"never"}))throw Error("Exact private worker hostname certificate and port 443 or 8443 are required");
 return true;
}
export async function createDurableWorker({root,requestKey,storageKey,authority,monthlyBytes=LIMITS.monthly,directMonthlyBytes=LIMITS.directMonthlyDefault,fixture=false,tls,encryptedScratch=false,direct}){
 const local=fixture===true,tlsFixture=fixture==="mtls",adapter=authorities.get(authority);
 if(!root||!root.startsWith("/")||typeof authority!=="function"||!Number.isSafeInteger(monthlyBytes)||monthlyBytes<1||monthlyBytes>LIMITS.monthly||!Number.isSafeInteger(directMonthlyBytes)||directMonthlyBytes<1||directMonthlyBytes>LIMITS.directMonthlyMax)throw Error("Explicit worker configuration required");
 if(!local&&(!adapter||(tlsFixture?(!adapter.tlsFixture||tls?.host!=="127.0.0.1"):adapter.local)||!tls?.key||!tls?.cert||!tls?.ca||typeof tls.host!=="string"||!tls.host||!Number.isInteger(tls.port)||tls.port<1||tls.port>65535||!CAP.test(tls.peerFingerprint)||encryptedScratch!==true))throw Error("Production mutual TLS, pinned client and verified encrypted scratch are required");
 if(!local&&!tlsFixture)verifyProductionPrivateTLS(tls);
 const directTest=direct?validateDirectConfig(direct,fixture,tls):false;
 const auth=checkedKey(requestKey,"Request authentication key"),encryption=checkedKey(storageKey,"Storage key");
 if(auth.equals(encryption)||adapter&&(auth.equals(adapter.key)||encryption.equals(adapter.key)))throw Error("Independent transport and storage keys required");
 let fatal=false,closed=false,server,directListener,activeId=null,receivingId=null,activeTask=Promise.resolve(),pressure=null,activeTranscode=null;
 await privateDir(root);
 const unlock=await acquireLock(join(root,"worker.lock"),()=>{fatal=true;pressure?.abort();server?.close();void directListener?.close();});
 const objects=join(root,"objects"),scratch=join(root,"scratch"),records=join(root,"jobs"),controlFile=join(root,"control.json"),jobs=new Map(),queue=[],reconciling=new Set(),purging=new Set();
 let control,controlQueue=Promise.resolve();
 const unusable=()=>closed||fatal;
 
 const queryAuthority=async(scope)=>{if(unusable())return false;let timer;try{const result=await Promise.race([authority(Object.freeze({...scope})),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),3000);timer.unref();})]);return unusable()?false:result;}catch{return false;}finally{clearTimeout(timer);}};
 const allowed=async(scope)=>await queryAuthority(scope)===true;

 const controlOp=fn=>{const op=controlQueue.then(async()=>{if(unusable())return false;try{
  const now=Date.now(),month=new Date(now).toISOString().slice(0,7);
  if(control.month>month||now<control.lastClock-5000){fatal=true;return false;}
  const updated={version:2,lastClock:Math.max(now,control.lastClock),month,bytes:month===control.month?control.bytes:0,directBytes:month===control.month?control.directBytes:0,nonces:control.nonces.filter(([,t])=>now-t<=90_000)};
  if(!fn(updated))return false;
  await writeSigned(controlFile,encryption,"control",updated);control=updated;return true;
 }catch{fatal=true;return false;}});controlQueue=op.catch(()=>{fatal=true;});return op;};
 const authenticate=async(req)=>{const ts=ownHeader(req,"x-giver-worker-time"),nonce=ownHeader(req,"x-giver-worker-nonce"),sig=ownHeader(req,"x-giver-worker-auth"),len=ownHeader(req,"content-length"),range=ownHeader(req,"range"),capability=ownHeader(req,"x-giver-worker-capability"),now=Date.now(),n=Number(ts);
  if(!/^\d{13}$/.test(ts)||!Number.isSafeInteger(n)||Math.abs(now-n)>30_000||!NONCE.test(nonce)||!CAP.test(capability)||!same(sig,mac(auth,canonical(req.method,req.url,ts,nonce,len,range,capability))))return false;
  return await controlOp(c=>{if(c.nonces.length>=2048||c.nonces.some(([key])=>key===nonce))return false;c.nonces.push([nonce,now]);return true;})?capability:false;};
 const reserve=bytes=>controlOp(c=>{if(!Number.isSafeInteger(bytes)||bytes<1||c.bytes+bytes>monthlyBytes)return false;c.bytes+=bytes;return true;});
 const reserveDirect=bytes=>controlOp(c=>{if(!Number.isSafeInteger(bytes)||bytes<1||c.directBytes+bytes>directMonthlyBytes)return false;c.directBytes+=bytes;return true;});
 const jobPath=id=>join(records,id+".json"),objectPath=id=>join(objects,id),scratchPath=id=>join(scratch,id);
 const purgeReceipt=id=>mac(encryption,"giver-podcast-purge-v1:"+id);
 async function saveJob(job){if(!validJob(job,job.id))throw Error("Invalid worker job");try{await writeSigned(jobPath(job.id),encryption,"job:"+job.id,job);jobs.set(job.id,job);}catch(e){fatal=true;throw e;}}
 async function removeDir(path){await rm(path,{recursive:true,force:true});await syncDir(dirname(path));}
 function jobScope(job,op,extra={}){return {op,id:job.id,capability:openCapability(encryption,job.id,job.capability),...extra};}
 async function cleanInterrupted(job){if(!await present(scratchPath(job.id)))return true;if(!await allowed(jobScope(job,job.state==="ready"?"cleanup-committed":"recover-interrupted",job.state==="ready"?{length:job.receipt.length,durationMs:job.receipt.durationMs,sha256:job.receipt.sha256}:{})))return false;await removeDir(scratchPath(job.id));return true;}
 async function reconcileCommit(job){
  if(reconciling.has(job.id)||purging.has(job.id)||activeId===job.id)return;
  reconciling.add(job.id);try{
   if(!await present(objectPath(job.id))){await saveJob({...job,state:"failed"});await cleanInterrupted(job);return;}
   const receipt=await readManifest(objectPath(job.id),job.id,encryption);
   if(!sameReceipt(receipt,job.receipt))throw Error("Existing object does not match durable receipt");
   if(await allowed(jobScope(job,"commit",{length:receipt.length,durationMs:receipt.durationMs,sha256:receipt.sha256}))){
    await saveJob({...job,state:"ready"});await cleanInterrupted(job);
   }
  }finally{reconciling.delete(job.id);}
 }
 try{
  await Promise.all([privateDir(objects),privateDir(scratch),privateDir(records)]);
  const hasControl=await present(controlFile),rootNames=await readdir(root),recordNames=await readdir(records);
  if(rootNames.some(name=>!["worker.lock","objects","scratch","jobs","control.json"].includes(name)&&!/^control\.json\.new-[a-f0-9]{16}$/.test(name)))throw Error("Unexpected worker root entry");
  if(!hasControl){
   if(recordNames.length||(await readdir(objects)).length||(await readdir(scratch)).length||rootNames.some(n=>n.startsWith("control.json.new-")))throw Error("Worker durable control record missing");
   const now=Date.now();control={version:2,lastClock:now,month:new Date(now).toISOString().slice(0,7),bytes:0,directBytes:0,nonces:[]};await writeSigned(controlFile,encryption,"control",control);
  }else{
   control=await readSigned(controlFile,encryption,"control");
   if(![1,2].includes(control.version)||!Number.isSafeInteger(control.lastClock)||control.lastClock<0||control.lastClock>8.64e15||!Number.isSafeInteger(control.bytes)||control.bytes<0||control.bytes>LIMITS.monthly||!/^\d{4}-(0[1-9]|1[0-2])$/.test(control.month)||new Date(control.lastClock).toISOString().slice(0,7)!==control.month||!Array.isArray(control.nonces)||control.nonces.length>2048||control.nonces.some(n=>!Array.isArray(n)||n.length!==2||!NONCE.test(n[0])||!Number.isSafeInteger(n[1]))||new Set(control.nonces.map(n=>n[0])).size!==control.nonces.length)throw Error("Invalid durable control record");
   if(control.version===1){
    if(Object.keys(control).sort().join(",")!=="bytes,lastClock,month,nonces,version")throw Error("Invalid legacy durable control record");
    // Old records shared the ledger across transports. Conservatively carry the old
    // total into BOTH ledgers for this UTC month; never grant a free migration reset.
    control={...control,version:2,directBytes:control.bytes};await writeSigned(controlFile,encryption,"control",control);
   }else if(Object.keys(control).sort().join(",")!=="bytes,directBytes,lastClock,month,nonces,version"||!Number.isSafeInteger(control.directBytes)||control.directBytes<0||control.directBytes>LIMITS.directMonthlyMax)throw Error("Invalid direct bandwidth record");
  }
  // A .new record was never committed; never interpret it as authorization.
  for(const n of rootNames)if(/^control\.json\.new-[a-f0-9]{16}$/.test(n))await rm(join(root,n),{force:true});
  await syncDir(root);
  if(recordNames.length>MAX_RECORDS*2)throw Error("Worker record capacity exceeded");
  for(const n of recordNames){
   if(/^[a-f0-9-]+\.json\.new-[a-f0-9]{16}$/.test(n)){await rm(join(records,n),{force:true});continue;}
   const id=n.endsWith(".json")?n.slice(0,-5):"";
   if(!ID.test(id))throw Error("Unexpected worker record");const j=await readSigned(jobPath(id),encryption,"job:"+id);
   if(!validJob(j,id))throw Error("Invalid worker record");if(j.state!=="purged"&&j.capability)openCapability(encryption,id,j.capability);jobs.set(id,j);
  }await syncDir(records);
  for(const id of await readdir(objects)){const j=jobs.get(id);if(!ID.test(id)||!j||!["ready","committing","purging"].includes(j.state))throw Error("Unreconciled worker object");if(j.state!=="purging"&&!sameReceipt(await readManifest(objectPath(id),id,encryption),j.receipt))throw Error("Object receipt mismatch");}
  for(const id of await readdir(scratch))if(!ID.test(id)||!jobs.has(id)||jobs.get(id).state==="purged")throw Error("Unreconciled worker staging");
  for(const [id,j] of jobs){
   if(j.state==="purged"){if(j.purgeReceipt!==purgeReceipt(id)||await present(objectPath(id))||await present(scratchPath(id)))throw Error("Purged object reappeared");continue;}
   if(j.state==="ready"&&!await present(objectPath(id)))throw Error("Ready object missing");
   if(["receiving","queued","processing"].includes(j.state)){await saveJob({...j,state:"failed"});await cleanInterrupted(j);}
   else if(j.state==="committing")await reconcileCommit(j);
   else if(["ready","failed"].includes(j.state))await cleanInterrupted(j);
   // Purge intent is never resumed automatically. An exact fresh purge permit is required.
  }
 }catch(e){await unlock();auth.fill(0);encryption.fill(0);throw e;}
 async function storage(){const names=await readdir(objects);let bytes=0;for(const id of names){if(!ID.test(id))throw Error("Unexpected object");const job=jobs.get(id);if(!job||job.state==="purging")throw Error("Pending purge blocks new admission");const m=await readManifest(objectPath(id),id,encryption);if(!sameReceipt(m,job.receipt))throw Error("Object receipt mismatch");bytes+=m.length;}return {count:names.length,bytes};}
 async function receive(req,path,len){const deadline=setTimeout(()=>req.destroy(),90_000);let bytes=0;const file=await open(path,"wx",0o600);try{for await(const data of req){bytes+=data.length;if(bytes>len||bytes>LIMITS.input)throw error(413,"Recording too large");await file.writeFile(data);}if(bytes!==len)throw error(400,"Recording length mismatch");await file.sync();}finally{clearTimeout(deadline);await file.close();}await syncDir(dirname(path));}
 function processNext(){
  if(activeId||unusable()||!queue.length)return;const id=queue.shift();activeId=id;pressure=new AbortController();
  activeTask=(async()=>{let job=jobs.get(id),checking=false;const watch=setInterval(()=>{if(checking)return;checking=true;void availableMemory().then(n=>{if(n<128*MiB)pressure?.abort();}).catch(()=>pressure?.abort()).finally(()=>{checking=false;});},1000);
   try{
    await saveJob({...job,state:"processing"});job=jobs.get(id);
    if(!await allowed(jobScope(job,"process")))throw error(403,"Processing unavailable");
    const usage=await storage();if(usage.count>=LIMITS.objects||usage.bytes+LIMITS.output>LIMITS.storage||await freeBytes(root)<LIMITS.free||await availableMemory()<LIMITS.ram)throw error(507,"Capacity unavailable");
    const dir=scratchPath(id),out=join(dir,"encoded.mp3");activeTranscode=transcode(join(dir,"source"),out,dir,pressure.signal);const meta=await activeTranscode;activeTranscode=null;
    const sealed=join(dir,"sealed");await mkdir(sealed,{mode:0o700});const receipt=await seal(out,sealed,id,encryption,meta);await syncDir(sealed);
    if(!await allowed(jobScope(job,"commit",{length:receipt.length,durationMs:receipt.durationMs,sha256:receipt.sha256})))throw error(403,"Commit unavailable");
    await saveJob({...job,state:"committing",receipt});job=jobs.get(id);
    if(!await allowed(jobScope(job,"commit",{length:receipt.length,durationMs:receipt.durationMs,sha256:receipt.sha256})))throw error(403,"Commit unavailable");
    if(await present(objectPath(id)))throw Error("Immutable object exists");
    await rename(sealed,objectPath(id));await syncDir(objects);await syncDir(dir);
    await saveJob({...job,state:"ready"});
    // Once committed the canonical recording is the sealed object; source scratch is still private.
    await cleanInterrupted(jobs.get(id));
   }catch{
    if(!fatal){try{const j=jobs.get(id);if(j?.state==="committing"&&await present(objectPath(id))){/* restart or a fresh status request reconciles */}else if(j?.state!=="ready"){await saveJob({...j,state:"failed"});await cleanInterrupted(j);}}catch{fatal=true;}}
   }finally{clearInterval(watch);pressure=null;activeTranscode=null;activeId=null;processNext();}
  })();
 }
 async function handle(req,res){
 try{
  if(unusable()||local&&req.socket.remoteAddress!=="127.0.0.1")return noStore(res,503);
  if(!local){const pin=req.socket.getPeerCertificate()?.fingerprint256?.replaceAll(":","").toLowerCase();if(!req.socket.authorized||!same(pin,tls.peerFingerprint))return noStore(res,403);
   if(!tlsFixture&&(req.socket.servername!=="podcast-media.joingiver.ca"||!(tls.port===443?["podcast-media.joingiver.ca","podcast-media.joingiver.ca:443"]:["podcast-media.joingiver.ca:8443"]).includes(req.headers.host)))return noStore(res,403);
  }
  const capability=await authenticate(req);if(!capability)return noStore(res,401);
  const match=/^\/v1\/(jobs|objects)\/([a-f0-9-]+)$/.exec(req.url??"");if(!match||!ID.test(match[2]))return noStore(res,404);
  const [,kind,id]=match,method=req.method,len=ownHeader(req,"content-length"),range=ownHeader(req,"range"),scope=(op,extras={})=>({op,id,capability,...extras});
  if(kind==="jobs"&&method==="PUT"){
   if(ownHeader(req,"content-type")!=="application/octet-stream"||!/^[1-9]\d*$/.test(len)||Number(len)>LIMITS.input||range||req.headers["transfer-encoding"])return noStore(res,413);
   if(receivingId||queue.length>=LIMITS.queue||jobs.has(id)||purging.has(id)||jobs.size>=MAX_RECORDS)return noStore(res,409);
   receivingId=id;let job;
   try{
    if(!await allowed(scope("upload",{length:Number(len)})))return noStore(res,403);
    if(await freeBytes(root)<LIMITS.free||await availableMemory()<LIMITS.ram||[...jobs.values()].filter(j=>j.state!=="purged").length>=LIMITS.objects||(await readdir(scratch)).length>=2)return noStore(res,507);
    if(await present(scratchPath(id))||await present(objectPath(id)))throw Error("Asset ID already exists");
    job={version:1,id,state:"receiving",length:Number(len),capability:protectCapability(encryption,id,capability)};
    await saveJob(job);await mkdir(scratchPath(id),{mode:0o700});await syncDir(scratch);
    await receive(req,join(scratchPath(id),"source"),Number(len));
    if(!await allowed(scope("upload-complete",{length:Number(len)})))throw error(403,"Upload no longer authorized");
    await saveJob({...job,state:"queued"});queue.push(id);processNext();return json(res,202,{state:"queued"});
   }catch(e){if(job&&!fatal){try{await saveJob({...job,state:"failed"});await cleanInterrupted(job);}catch{fatal=true;}}throw e;}finally{receivingId=null;}
  }
  if(len&&len!=="0"||req.headers["transfer-encoding"])return noStore(res,400);
  if(kind==="jobs"&&method==="GET"&&!range){
   if(!await allowed(scope("status")))return noStore(res,404);let j=jobs.get(id);if(!j)return noStore(res,404);
   if(j.state==="committing"){await reconcileCommit(j);j=jobs.get(id);}
   if(!await allowed(scope("status")))return noStore(res,404);
   return json(res,200,j.state==="ready"?{state:"ready",receipt:j.receipt}:j.state==="purged"?{id,state:"purged",receipt:j.purgeReceipt}:{state:j.state==="receiving"?"queued":j.state==="committing"?"processing":j.state==="purging"?"failed":j.state});
  }
  if(kind==="objects"&&method==="DELETE"&&!range){
   if(!await allowed(scope("purge")))return noStore(res,404);
   if(receivingId===id||activeId===id||queue.includes(id)||reconciling.has(id)||purging.has(id))return noStore(res,409);
   purging.add(id);try{
    let j=jobs.get(id);if(j?.state==="purged"){if(await present(objectPath(id))||await present(scratchPath(id)))throw Error("Purged object reappeared");return await allowed(scope("purge"))?json(res,200,{id,state:"purged",receipt:j.purgeReceipt}):noStore(res,404);}
    if(!j&&jobs.size>=MAX_RECORDS)return noStore(res,507);
    await saveJob({...j,version:1,id,length:j?.length??0,state:"purging"});j=jobs.get(id);
    if(!await allowed(scope("purge")))return noStore(res,404);
    await removeDir(objectPath(id));await removeDir(scratchPath(id));
    if(await present(objectPath(id))||await present(scratchPath(id)))throw Error("Purge not verified");
    const tombstone={version:1,id,state:"purged",length:0,purgeReceipt:purgeReceipt(id)};await saveJob(tombstone);
    return json(res,200,{id,state:"purged",receipt:tombstone.purgeReceipt});
   }finally{purging.delete(id);}
  }
  if(kind!=="objects"||!["GET","HEAD"].includes(method))return noStore(res,405);
  if(jobs.get(id)?.state!=="ready"||purging.has(id))return noStore(res,404);
  const readScope=scope(method==="HEAD"?"head":"range",{range:range||null});
  if(!await allowed(readScope))return noStore(res,404);
  const meta=await readManifest(objectPath(id),id,encryption);if(!sameReceipt(meta,jobs.get(id)?.receipt))return noStore(res,503);
  if(method==="HEAD"){if(range||!await allowed(readScope)||jobs.get(id)?.state!=="ready"||purging.has(id))return noStore(res,404);return noStore(res,200,null,{"content-type":"audio/mpeg","content-length":meta.length,"accept-ranges":"bytes"});}
  const bounds=strictRange(range,meta.length);if(!bounds)return noStore(res,416,null,{"content-range":"bytes */"+meta.length});
  const count=bounds.end-bounds.start+1;if(!await reserve(count))return noStore(res,429);
  const bytes=await readRange(objectPath(id),id,encryption,meta,bounds.start,bounds.end);
  if(bytes.length!==count||!await allowed(readScope)||jobs.get(id)?.state!=="ready"||purging.has(id))return noStore(res,404);
  return noStore(res,206,bytes,{"content-type":"audio/mpeg","content-length":bytes.length,"content-range":"bytes "+bounds.start+"-"+bounds.end+"/"+meta.length,"accept-ranges":"bytes","x-giver-worker-range-sha256":sha(bytes)});
 }catch(e){if(!res.headersSent)noStore(res,Number.isInteger(e.status)?e.status:503);else res.destroy();}
 }
 const options={maxHeaderSize:8192,requestTimeout:95_000,headersTimeout:10_000};
 server=local?createHttpServer(options,handle):createHttpsServer({...options,key:tls.key,cert:tls.cert,ca:tls.ca,requestCert:true,rejectUnauthorized:true,minVersion:"TLSv1.2",handshakeTimeout:10_000},handle);
 server.maxConnections=12;server.keepAliveTimeout=3000;
 const directAsset=async(id)=>{
  if(unusable()||jobs.get(id)?.state!=="ready"||purging.has(id))return null;
  const manifest=await readManifest(objectPath(id),id,encryption);
  return !unusable()&&jobs.get(id)?.state==="ready"&&!purging.has(id)&&sameReceipt(manifest,jobs.get(id)?.receipt)?manifest:null;
 };
 try{if(direct)directListener=createDirectListener({direct,test:directTest,available:()=>!unusable(),authority:queryAuthority,allow:allowed,asset:directAsset,read:(id,meta,start,end)=>readRange(objectPath(id),id,encryption,meta,start,end),reserve:reserveDirect});}catch(e){await unlock();auth.fill(0);encryption.fill(0);adapter?.dispose();throw e;}
 return {server,directOrigin:()=>directListener?.origin(),async listen(){if(unusable())throw Error("Worker unavailable");await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(local?0:tls.port,local?"127.0.0.1":tls.host,resolve);});try{await directListener?.listen();}catch(e){await this.close();throw e;}return (local?"http://127.0.0.1:":"https://"+tls.host+":")+server.address().port;},async close(){if(closed)return;closed=true;pressure?.abort();await directListener?.close();await new Promise(resolve=>server.close(()=>resolve()));await activeTask.catch(()=>{});await controlQueue;await unlock();auth.fill(0);encryption.fill(0);adapter?.dispose();}};
}

