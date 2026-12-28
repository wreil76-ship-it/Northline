// Loopback-only isolation proof. No live Giv'er adapter, credentials or public listener.
// Production integration is intentionally blocked pending lifecycle migration and review.
import { createServer } from "node:http";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, constants } from "node:fs";
import { chmod, mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec=promisify(execFile), MiB=1024*1024, chunkSize=64*1024, wrapper=28;
export const LIMITS=Object.freeze({input:40*MiB,output:24*MiB,seconds:3600,objects:12,storage:288*MiB,range:MiB,monthly:1024*MiB,queue:1,free:1024*MiB,ram:256*MiB});
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const FORMATS="mp3,wav,mov,flac,ogg",CODECS=new Set(["mp3","aac","flac","opus","vorbis","pcm_s16le","pcm_s24le","pcm_s32le","pcm_f32le","pcm_u8"]);
const error=(status,message)=>Object.assign(new Error(message),{status});
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const mac=(key,text)=>createHmac("sha256",key).update(text).digest("hex");
function same(a,b) {return typeof a==="string"&&/^[a-f0-9]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));}
function canonical(method,path,time,nonce,length,range) {return JSON.stringify([method,path,time,nonce,length,range]);}
export function fixtureHeaders(key,method,path,{length="",range="",time=Date.now(),nonce=randomBytes(16).toString("hex")}={}) {
 const t=String(time),len=String(length);
 return {"x-giver-worker-time":t,"x-giver-worker-nonce":nonce,"x-giver-worker-auth":mac(key,canonical(method,path,t,nonce,len,range)),...(len?{"content-length":len}:{}),...(range?{range}:{})};
}
function checkedKey(key,label){if(!Buffer.isBuffer(key)||key.length!==32)throw new Error(label+" needs exactly 32 bytes");return Buffer.from(key);}
function objectKey(key,id){return createHmac("sha256",key).update("giver-podcast-blob-v1:"+id).digest();}
function aad(id,index,length){return Buffer.from(JSON.stringify(["giver-podcast-chunk-v1",id,index,length]));}
function docSignature(key,id,body){return mac(key,"giver-podcast-manifest-v1:"+id+":"+JSON.stringify(body));}
async function atomicJson(file,value){const tmp=file+".new-"+randomBytes(8).toString("hex");try{await writeFile(tmp,JSON.stringify(value),{flag:"wx",mode:0o600});await rename(tmp,file);}finally{await rm(tmp,{force:true});}}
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
export async function createPrototypeWorker({root,requestKey,storageKey,authority,monthlyBytes=LIMITS.monthly}){
 if(!root||typeof authority!=="function"||!Number.isSafeInteger(monthlyBytes)||monthlyBytes<1||monthlyBytes>LIMITS.monthly)throw new Error("Explicit local fixture options required");
 const auth=checkedKey(requestKey,"Request authentication key"),encryption=checkedKey(storageKey,"Storage key");
 if(auth.equals(encryption))throw new Error("Separate encryption and authentication keys required");
 await mkdir(root,{recursive:true,mode:0o700});await chmod(root,0o700);
 const objects=join(root,"objects"),scratch=join(root,"scratch"),ledger=join(root,"monthly.json");
 await mkdir(objects,{mode:0o700,recursive:true});await mkdir(scratch,{mode:0o700,recursive:true});
 // The harness requires a fresh root; a real restart/recovery reconciler is a release blocker.
 if((await readdir(objects)).length||(await readdir(scratch)).length)throw new Error("Prototype refuses nonempty asset/scratch root");
 const nonceCache=new Map(),jobs=new Map(),queue=[];let active=false,receiving=false,closed=false,budgetQueue=Promise.resolve(),budgetBroken=false;
 const allowed=async(scope)=>{try{return await Promise.race([authority(Object.freeze({...scope})),new Promise(resolve=>{const t=setTimeout(()=>resolve(false),3000);t.unref();})])===true;}catch{return false;}};
 const authenticate=(req)=>{const ts=ownHeader(req,"x-giver-worker-time"),nonce=ownHeader(req,"x-giver-worker-nonce"),sig=ownHeader(req,"x-giver-worker-auth"),len=ownHeader(req,"content-length"),range=ownHeader(req,"range"),now=Date.now(),n=Number(ts);
 if(!/^\d{13}$/.test(ts)||!Number.isSafeInteger(n)||Math.abs(now-n)>30_000||!/^[a-f0-9]{32}$/.test(nonce)||!same(sig,mac(auth,canonical(req.method,req.url,ts,nonce,len,range))))return false;
 for(const [k,v] of nonceCache)if(now-v>60_000)nonceCache.delete(k);if(nonceCache.has(nonce)||nonceCache.size>=2048)return false;nonceCache.set(nonce,now);return true;};
 const storage=async()=>{const names=await readdir(objects);let bytes=0;for(const id of names){if(!ID.test(id))throw new Error("Unexpected storage entry");const m=await readManifest(join(objects,id),id,encryption);bytes+=m.length;}return {count:names.length,bytes};};
 const reserve=bytes=>{const op=budgetQueue.then(async()=>{if(budgetBroken)return false;const month=new Date().toISOString().slice(0,7);let state;try{state=JSON.parse(await readFile(ledger,"utf8"));}catch(e){if(e.code!=="ENOENT"){budgetBroken=true;return false;}state={month,bytes:0};}
 if(typeof state.month!=="string"||! /^\d{4}-\d{2}$/.test(state.month)||!Number.isSafeInteger(state.bytes)||state.bytes<0||state.month>month){budgetBroken=true;return false;}if(state.month!==month)state={month,bytes:0};if(state.bytes+bytes>monthlyBytes)return false;
 state.bytes+=bytes;try{await atomicJson(ledger,state);return true;}catch{budgetBroken=true;return false;}});budgetQueue=op.catch(()=>{budgetBroken=true;});return op;};
 async function receive(req,path,len){
 const deadline=setTimeout(()=>req.destroy(),90_000);let bytes=0;const file=await open(path,"wx",0o600);
 try{for await(const data of req){bytes+=data.length;if(bytes>len||bytes>LIMITS.input)throw error(413,"Recording too large");await file.writeFile(data);}if(bytes!==len)throw error(400,"Recording length mismatch");}
 finally{clearTimeout(deadline);await file.close();}
 }
 async function processNext(){
 if(active||closed||!queue.length)return;active=true;const job=queue.shift();job.state="processing";const pressure=new AbortController();let checking=false;
 const watch=setInterval(()=>{if(checking)return;checking=true;void availableMemory().then(n=>{if(n<128*MiB)pressure.abort();}).catch(()=>pressure.abort()).finally(()=>{checking=false;});},1000);
 try{
  if(!await allowed({op:"process",id:job.id}))throw error(403,"Processing unavailable");
  const usage=await storage();if(usage.count>=LIMITS.objects||usage.bytes+LIMITS.output>LIMITS.storage||await freeBytes(root)<LIMITS.free||await availableMemory()<LIMITS.ram)throw error(507,"Capacity unavailable");
  const out=join(job.dir,"encoded.mp3"),meta=await transcode(job.input,out,job.dir,pressure.signal);
  const sealed=join(job.dir,"sealed");await mkdir(sealed,{mode:0o700});const receipt=await seal(out,sealed,job.id,encryption,meta);
  if(!await allowed({op:"commit",id:job.id,length:receipt.length,sha256:receipt.sha256}))throw error(403,"Commit unavailable");
  await rename(sealed,join(objects,job.id));job.state="ready";job.receipt=receipt;
 }catch{job.state="failed";}finally{clearInterval(watch);await rm(job.dir,{recursive:true,force:true});active=false;void processNext();}
 }
 const server=createServer({maxHeaderSize:8192,requestTimeout:95_000,headersTimeout:10_000},async(req,res)=>{
 try{
  if(closed||req.socket.remoteAddress!=="127.0.0.1")return noStore(res,403);
  if(!authenticate(req))return noStore(res,401);
  const match=/^\/v1\/(jobs|objects)\/([a-f0-9-]+)$/.exec(req.url??"");if(!match||!ID.test(match[2]))return noStore(res,404);
  const [,kind,id]=match,method=req.method,len=ownHeader(req,"content-length"),range=ownHeader(req,"range");
  if(kind==="jobs"&&method==="PUT"){
   if(ownHeader(req,"content-type")!=="application/octet-stream"||! /^[1-9]\d*$/.test(len)||Number(len)>LIMITS.input||range||req.headers["transfer-encoding"])return noStore(res,413);
   if(receiving||queue.length>=LIMITS.queue||jobs.has(id)||jobs.size>=32)return noStore(res,409);
   receiving=true;let dir;
   try{if(!await allowed({op:"upload",id,length:Number(len)}))return noStore(res,403);if(await freeBytes(root)<LIMITS.free||await availableMemory()<LIMITS.ram)return noStore(res,507);
   dir=await mkdtemp(join(scratch,"job-"));const input=join(dir,"source");await receive(req,input,Number(len));if(!await allowed({op:"upload-complete",id,length:Number(len)}))return noStore(res,403);
   const job={id,dir,input,state:"queued"};jobs.set(id,job);queue.push(job);dir=null;void processNext();return json(res,202,{state:"queued"});
   }finally{receiving=false;if(dir)await rm(dir,{recursive:true,force:true});}
  }
  if(len&&len!=="0"||req.headers["transfer-encoding"])return noStore(res,400);
  if(kind==="jobs"&&method==="GET"&&!range){if(!await allowed({op:"status",id}))return noStore(res,404);const j=jobs.get(id);return j?json(res,200,{state:j.state,...(j.receipt?{receipt:j.receipt}:{})}):noStore(res,404);}
  if(kind==="objects"&&method==="DELETE"&&!range){if(!await allowed({op:"purge",id}))return noStore(res,404);if(queue.some(j=>j.id===id)||jobs.get(id)?.state==="processing")return noStore(res,409);await rm(join(objects,id),{recursive:true,force:true});jobs.delete(id);return noStore(res,204);}
  if(kind!=="objects"||!["GET","HEAD"].includes(method))return noStore(res,405);
  const folder=join(objects,id);if(!jobs.get(id)?.receipt)return noStore(res,404);
  const scope={op:method==="HEAD"?"head":"range",id,range:range||null};
  if(!await allowed(scope))return noStore(res,404);const meta=await readManifest(folder,id,encryption);
  if(method==="HEAD"){if(range||!await allowed(scope))return noStore(res,404);return noStore(res,200,null,{"content-type":"audio/mpeg","content-length":meta.length,"accept-ranges":"bytes"});}
  const bounds=strictRange(range,meta.length);if(!bounds)return noStore(res,416,null,{"content-range":"bytes */"+meta.length});
  const count=bounds.end-bounds.start+1;if(!await reserve(count))return noStore(res,429);const bytes=await readRange(folder,id,encryption,meta,bounds.start,bounds.end);
  if(bytes.length!==count||!await allowed(scope))return noStore(res,404);
  return noStore(res,206,bytes,{"content-type":"audio/mpeg","content-length":bytes.length,"content-range":"bytes "+bounds.start+"-"+bounds.end+"/"+meta.length,"accept-ranges":"bytes"});
 }catch(e){if(!res.headersSent)noStore(res,Number.isInteger(e.status)?e.status:503);else res.destroy();}});
 server.maxConnections=12;server.keepAliveTimeout=3000;
 return {server,async listen(){await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});return "http://127.0.0.1:"+server.address().port;},async close(){closed=true;await new Promise(resolve=>server.close(resolve));while(active)await new Promise(r=>setTimeout(r,30));for(const j of queue)await rm(j.dir,{recursive:true,force:true});auth.fill(0);encryption.fill(0);}};
}
