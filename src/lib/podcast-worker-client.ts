import { createHash,createHmac,randomBytes,timingSafeEqual } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { readFile } from "node:fs/promises";
import { Readable,Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { directPodcastBudget } from "./podcast-direct-budget";

const MiB=1024*1024;
export const REMOTE_PODCAST_LIMITS={inputBytes:40*MiB,episodeBytes:24*MiB,durationSeconds:3600,storageBytes:288*MiB,rangeBytes:MiB,globalEpisodes:12} as const;
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HEX=/^[a-f0-9]{64}$/;
const CALLBACK="/api/internal/podcast-worker/admission";
type Config={origin:URL;requestKey:Buffer;callbackKey:Buffer;fixture:boolean;certPath?:string;keyPath?:string;caPath?:string};
function config():Config|null{
 try{
  const origin=new URL(process.env.GIVER_PODCAST_WORKER_URL??"");
  const req=process.env.GIVER_PODCAST_WORKER_REQUEST_KEY??"",cb=process.env.GIVER_PODCAST_WORKER_CALLBACK_KEY??"";
  if(!HEX.test(req)||!HEX.test(cb)||req===cb||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=="/")return null;
  const fixture=process.env.GIVER_PODCAST_WORKER_TEST_LOOPBACK==="1"&&!process.env.FLY_APP_NAME&&!process.env.CURSOR_APP_ID&&!process.env.DATABASE_URL&&!process.env.DATABASE_URL_UNPOOLED&&/^\/tmp\/giver-podcast-worker-fixture-[^/]+$/.test(process.env.DATA_DIR??"")&&origin.protocol==="http:"&&origin.hostname==="127.0.0.1"&&!!origin.port;
  const certPath=process.env.GIVER_PODCAST_WORKER_TLS_CERT_FILE,keyPath=process.env.GIVER_PODCAST_WORKER_TLS_KEY_FILE,caPath=process.env.GIVER_PODCAST_WORKER_TLS_CA_FILE;
  if(!fixture&&(!["https://podcast-media.joingiver.ca","https://podcast-media.joingiver.ca:8443"].includes(origin.origin)||!certPath?.startsWith("/")||!keyPath?.startsWith("/")||!caPath?.startsWith("/")))return null;
  return {origin,fixture,requestKey:Buffer.from(req,"hex"),callbackKey:Buffer.from(cb,"hex"),certPath,keyPath,caPath};
 }catch{return null;}
}
export const remotePodcastSelected=()=>process.env.GIVER_PODCAST_REMOTE_ENABLED==="1";
export const remotePodcastConfigured=()=>config()!==null;
export const remotePodcastEnabled=()=>remotePodcastSelected()&&remotePodcastConfigured();
// The browser-facing media host is deliberately different from the pinned private worker ingress.
export function directPodcastOrigin():string|null{
 if(process.env.GIVER_PODCAST_DIRECT_ENABLED!=="1"||!remotePodcastEnabled()||!directPodcastBudget())return null;
 const value=process.env.GIVER_PODCAST_DIRECT_ORIGIN??"";
 if(value==="https://listen.joingiver.ca"&&new URL(process.env.GIVER_PODCAST_WORKER_URL??"").origin==="https://podcast-media.joingiver.ca:8443")return value;
 const fixture=process.env.GIVER_PODCAST_WORKER_TEST_LOOPBACK==="1"&&!process.env.FLY_APP_NAME&&!process.env.CURSOR_APP_ID&&!process.env.DATABASE_URL&&!process.env.DATABASE_URL_UNPOOLED&&/^\/tmp\/giver-podcast-worker-fixture-[^/]+$/.test(process.env.DATA_DIR??"");
 if(fixture&&/^https:\/\/(127\.0\.0\.1|listen\.giver\.localhost):[1-9][0-9]{0,4}$/.test(value)){try{const url=new URL(value);return url.origin===value?value:null;}catch{}}
 return null;
}
export const directPodcastEnabled=()=>directPodcastOrigin()!==null;
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
export const remoteCapabilityHash=(value:string)=>hash(value);
export function remoteJobCapability(id:string){const c=config();if(!c||!ID.test(id))throw new Error("Podcast worker unavailable");return createHmac("sha256",c.requestKey).update("giver-podcast-job-v1:"+id).digest("hex");}
export type RemoteReceipt={version:1,length:number,durationMs:number,sha256:string};
export function validRemoteReceipt(v:unknown):v is RemoteReceipt{
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 const b=v as Record<string,unknown>;
 return Object.keys(b).sort().join(",")==="durationMs,length,sha256,version"&&b.version===1&&Number.isInteger(b.length)&&Number(b.length)>0&&Number(b.length)<=REMOTE_PODCAST_LIMITS.episodeBytes&&Number.isInteger(b.durationMs)&&Number(b.durationMs)>=100&&Number(b.durationMs)<=3_600_100&&typeof b.sha256==="string"&&HEX.test(b.sha256);
}
type WorkerResult={status:number;headers:import("node:http").IncomingHttpHeaders;body:Buffer};
async function send(method:"PUT"|"GET"|"HEAD"|"DELETE",kind:"jobs"|"objects",id:string,capability:string,options:{body?:ReadableStream<Uint8Array>;length?:number;range?:string;signal?:AbortSignal;responseLimit?:number}={}):Promise<WorkerResult>{
 const c=config();if(!c||!ID.test(id)||!HEX.test(capability))throw new Error("Podcast worker unavailable");
 const path="/v1/"+kind+"/"+id,nonce=randomBytes(16).toString("hex"),time=String(Date.now()),length=options.length===undefined?(method==="DELETE"?"0":""):String(options.length),range=options.range??"";
 const signature=createHmac("sha256",c.requestKey).update(JSON.stringify([method,path,time,nonce,length,range,capability])).digest("hex");
 const headers:Record<string,string>={"x-giver-worker-time":time,"x-giver-worker-nonce":nonce,"x-giver-worker-auth":signature,"x-giver-worker-capability":capability,"accept-encoding":"identity"};
 if(length)headers["content-length"]=length;
 if(range)headers.range=range;
 if(options.body)headers["content-type"]="application/octet-stream";
 const timeout=method==="PUT"?95_000:8_000,signal=AbortSignal.any([AbortSignal.timeout(timeout),...(options.signal?[options.signal]:[])]);
 const tls=c.fixture?{}:{cert:await readFile(c.certPath!),key:await readFile(c.keyPath!),ca:await readFile(c.caPath!),rejectUnauthorized:true,minVersion:"TLSv1.2" as const};
 try{
  return await new Promise<WorkerResult>((resolve,reject)=>{
   let finished=false;
   const fail=()=>{if(!finished){finished=true;reject(new Error("Podcast worker unavailable"));}};
   const req=(c.fixture?httpRequest:httpsRequest)(new URL(path,c.origin),{...tls,method,headers,signal,agent:false},res=>{
    let total=0;const chunks:Buffer[]=[];
    if(!res.statusCode||res.statusCode>=300&&res.statusCode<400||res.headers["content-encoding"]&&res.headers["content-encoding"]!=="identity"){res.destroy();fail();return;}
    res.on("data",part=>{const b=Buffer.from(part);total+=b.length;if(total>(options.responseLimit??8192)){res.destroy();req.destroy();fail();}else chunks.push(b);});
    res.on("error",fail);res.on("aborted",fail);
    res.on("end",()=>{if(!finished){finished=true;resolve({status:res.statusCode!,headers:res.headers,body:Buffer.concat(chunks)});}});
   });
   req.on("error",fail);
   if(options.body){
    let seen=0;const limit=options.length??0;
    const bounded=new Transform({transform(chunk,_encoding,callback){seen+=chunk.length;if(seen>limit||seen>REMOTE_PODCAST_LIMITS.inputBytes)callback(new Error("Length mismatch"));else callback(null,chunk);},flush(callback){callback(seen===limit?undefined:new Error("Length mismatch"));}});
    void pipeline(Readable.fromWeb(options.body as never),bounded,req).catch(fail);
   }else req.end();
  });
 }finally{c.requestKey.fill(0);c.callbackKey.fill(0);}
}
function parsed(body:Buffer):Record<string,unknown>{const v:unknown=JSON.parse(body.toString("utf8"));if(!v||typeof v!=="object"||Array.isArray(v))throw new Error("Invalid worker response");return v as Record<string,unknown>;}
export async function queueRemotePodcast(id:string,capability:string,request:Request,length:number){
 if(!request.body||!Number.isInteger(length)||length<1||length>REMOTE_PODCAST_LIMITS.inputBytes)throw new Error("Invalid upload length");
 const r=await send("PUT","jobs",id,capability,{body:request.body,length,signal:request.signal,responseLimit:2048});
 if(r.status!==202||parsed(r.body).state!=="queued")throw new Error("Podcast worker did not accept upload");
}
export async function remotePodcastStatus(id:string,capability:string){
 const r=await send("GET","jobs",id,capability);
 if(r.status!==200)throw new Error("Podcast worker status unavailable");
 const data=parsed(r.body);
 if(data.state==="ready"&&validRemoteReceipt(data.receipt))return {state:"ready" as const,receipt:data.receipt};
 if(data.state==="queued"||data.state==="processing"||data.state==="failed"||data.state==="receiving"||data.state==="purge_pending")return {state:data.state};
 throw new Error("Invalid worker status");
}
export async function readRemotePodcastRange(id:string,capability:string,start:number,end:number,length:number,signal?:AbortSignal){
 const count=end-start+1;if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||!Number.isSafeInteger(length)||start<0||end>=length||count<1||count>REMOTE_PODCAST_LIMITS.rangeBytes)throw new Error("Invalid worker range");
 const r=await send("GET","objects",id,capability,{range:"bytes="+start+"-"+end,signal,responseLimit:count});
 if(r.status!==206||r.headers["content-type"]!=="audio/mpeg"||r.headers["content-length"]!==String(count)||r.headers["content-range"]!=="bytes "+start+"-"+end+"/"+length||r.body.length!==count||r.headers["x-giver-worker-range-sha256"]!==hash(r.body))throw new Error("Worker range unavailable");
 return r.body;
}
export async function headRemotePodcast(id:string,capability:string,length:number,signal?:AbortSignal){
 const r=await send("HEAD","objects",id,capability,{signal,responseLimit:1});
 if(r.status!==200||r.headers["content-type"]!=="audio/mpeg"||r.headers["content-length"]!==String(length)||r.body.length!==0)throw new Error("Worker recording unavailable");
}
export async function purgeRemotePodcast(id:string,capability:string):Promise<{id:string;state:"purged";receipt:string}>{
 const r=await send("DELETE","objects",id,capability);
 const data=parsed(r.body);
 if(r.status!==200||data.id!==id||data.state!=="purged"||typeof data.receipt!=="string"||!HEX.test(data.receipt)||Object.keys(data).sort().join(",")!=="id,receipt,state")throw new Error("Remote purge not verified");
 return {id,state:"purged",receipt:data.receipt};
}
export type WorkerScope={op:"upload"|"upload-complete"|"process"|"commit"|"status"|"head"|"range"|"purge"|"recover-interrupted"|"cleanup-committed";id:string;capability:string;length?:number;durationMs?:number;sha256?:string;range?:string|null};
export type DirectWorkerScope=
 |{op:"direct-bootstrap";id:string;capability:string;cookieHash:string}
 |{op:"direct-open";id:string;capability:string;requestId:string;method:"GET"|"HEAD";range:string|null}
 |{op:"direct-range";id:string;capability:string;requestId:string;objectId:string;start:number;end:number}
 |{op:"direct-head";id:string;capability:string;requestId:string;objectId:string};
export function isDirectWorkerScope(scope:WorkerScope|DirectWorkerScope):scope is DirectWorkerScope{return scope.op.startsWith("direct-");}
export async function authenticateWorkerCallback(request:Request):Promise<{scope:WorkerScope|DirectWorkerScope;nonce:string}|null>{
 const c=config();if(!c||request.method!=="POST"||new URL(request.url).pathname!==CALLBACK||new URL(request.url).search||request.headers.get("content-type")!=="application/json")return null;
 try{
  const t=request.headers.get("x-giver-worker-time")??"",nonce=request.headers.get("x-giver-worker-nonce")??"",sig=request.headers.get("x-giver-worker-auth")??"";
  const n=Number(t);if(!/^\d{13}$/.test(t)||!Number.isSafeInteger(n)||Math.abs(Date.now()-n)>30_000||!/^[a-f0-9]{32}$/.test(nonce)||!HEX.test(sig)||!request.body)return null;
  const reader=request.body.getReader(),parts:Buffer[]=[];let count=0,timedOut=false;const deadline=setTimeout(()=>{timedOut=true;void reader.cancel().catch(()=>undefined);},5000);
  try{while(true){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>2048)return null;parts.push(Buffer.from(value));}}finally{clearTimeout(deadline);await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  if(timedOut)return null;
  const bytes=Buffer.concat(parts),expected=createHmac("sha256",c.callbackKey).update(JSON.stringify(["POST",CALLBACK,t,nonce,hash(bytes)])).digest("hex");
  if(!timingSafeEqual(Buffer.from(sig,"hex"),Buffer.from(expected,"hex")))return null;
  const scope=parsed(bytes);
  if(typeof scope.op!=="string"||typeof scope.id!=="string"||!ID.test(scope.id)||typeof scope.capability!=="string"||!HEX.test(scope.capability))return null;
  if(scope.op.startsWith("direct-")){
  if(!directPodcastEnabled())return null;
  const extras=scope.op==="direct-bootstrap"?["cookieHash"]:scope.op==="direct-open"?["method","range","requestId"]:scope.op==="direct-range"?["requestId","objectId","start","end"]:scope.op==="direct-head"?["requestId","objectId"]:null;
  if(!extras||Object.keys(scope).sort().join(",")!==["op","id","capability",...extras].sort().join(","))return null;
  if(scope.op==="direct-bootstrap"){if(typeof scope.cookieHash!=="string"||!HEX.test(scope.cookieHash))return null;}
  else {
   if(typeof scope.requestId!=="string"||!ID.test(scope.requestId))return null;
   if(scope.op==="direct-open"){
    if(scope.method!=="GET"&&scope.method!=="HEAD"||scope.method==="HEAD"&&scope.range!==null||scope.range!==null&&(typeof scope.range!=="string"||scope.range.length>100||!/^bytes=\d*-\d*$/.test(scope.range)))return null;
   }else{
    if(typeof scope.objectId!=="string"||!ID.test(scope.objectId))return null;
    if(scope.op==="direct-range"&&(!Number.isSafeInteger(scope.start)||!Number.isSafeInteger(scope.end)||Number(scope.start)<0||Number(scope.end)<Number(scope.start)||Number(scope.end)>=REMOTE_PODCAST_LIMITS.episodeBytes||Number(scope.end)-Number(scope.start)+1>REMOTE_PODCAST_LIMITS.rangeBytes))return null;
   }
  }
  return {scope:scope as DirectWorkerScope,nonce};
 }
 const basic=["op","id","capability"],extras=scope.op==="upload"||scope.op==="upload-complete"?["length"]:(scope.op==="commit"||scope.op==="cleanup-committed")?["length","durationMs","sha256"]:scope.op==="head"||scope.op==="range"?["range"]:[];
  if(!["upload","upload-complete","process","commit","status","head","range","purge","recover-interrupted","cleanup-committed"].includes(scope.op)||Object.keys(scope).sort().join(",")!==[...basic,...extras].sort().join(","))return null;
  if((scope.op==="upload"||scope.op==="upload-complete")&&(!Number.isInteger(scope.length)||Number(scope.length)<1||Number(scope.length)>REMOTE_PODCAST_LIMITS.inputBytes))return null;
  if((scope.op==="commit"||scope.op==="cleanup-committed")&&!validRemoteReceipt({version:1,length:scope.length,durationMs:scope.durationMs,sha256:scope.sha256}))return null;
  if(scope.op==="head"&&scope.range!==null||scope.op==="range"&&(typeof scope.range!=="string"||!/^bytes=(0|[1-9]\d*)-(0|[1-9]\d*)$/.test(scope.range)))return null;
  return {scope:scope as WorkerScope,nonce};
 }catch{return null;}finally{c.requestKey.fill(0);c.callbackKey.fill(0);}
}

