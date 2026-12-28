// Explicit production entry point. Never started by the existing web app.
// Requires separate provider approval, reviewed deployment and real encrypted scratch.
import { readFile } from "node:fs/promises";
import { createDurableWorker, createWorkerAuthority, LIMITS } from "./durable.mjs";
function required(name){const value=process.env[name];if(!value)throw Error("Required worker config missing: "+name);return value;}
async function bytes(name){return readFile(required(name));}
async function key(name){const value=(await bytes(name)).toString("utf8").trim();if(!/^[a-f0-9]{64}$/.test(value))throw Error("Invalid independent worker key file");return Buffer.from(value,"hex");}
let worker,directKey;
try{
 if(process.env.GIVER_MEDIA_WORKER_ENABLE!=="1")throw Error("Explicit worker enablement required");
 if(process.env.GIVER_MEDIA_WORKER_ENCRYPTED_SCRATCH!=="verified")throw Error("Operator must independently verify encrypted storage and scratch");
 const monthlyRaw=process.env.GIVER_MEDIA_WORKER_MONTHLY_BYTES,monthlyBytes=monthlyRaw?Number(monthlyRaw):LIMITS.monthly;
 const directRaw=process.env.GIVER_MEDIA_WORKER_DIRECT_MONTHLY_MIB;
 if(directRaw!==undefined&&(!/^[1-9]\d{0,4}$/.test(directRaw)||Number(directRaw)>20480))throw Error("Direct monthly MiB must be an explicit integer 1–20480");
 const directMonthlyBytes=directRaw===undefined?LIMITS.directMonthlyDefault:Number(directRaw)*1048576;
 if(process.env.GIVER_MEDIA_WORKER_CALLBACK_TRANSPORT!=="verified-https-hmac")throw Error("Explicit verified HTTPS/HMAC callback transport required");
 const [requestKey,storageKey,callbackKey,keyIn,certIn,caIn,caOut]=await Promise.all([
  key("GIVER_MEDIA_WORKER_REQUEST_KEY_FILE"),key("GIVER_MEDIA_WORKER_STORAGE_KEY_FILE"),key("GIVER_MEDIA_WORKER_CALLBACK_KEY_FILE"),
  bytes("GIVER_MEDIA_WORKER_TLS_KEY_FILE"),bytes("GIVER_MEDIA_WORKER_TLS_CERT_FILE"),bytes("GIVER_MEDIA_WORKER_TLS_CA_FILE"),
  process.env.GIVER_MEDIA_WORKER_CALLBACK_TLS_CA_FILE?bytes("GIVER_MEDIA_WORKER_CALLBACK_TLS_CA_FILE"):Promise.resolve(undefined)]);
 try{
  const authority=createWorkerAuthority({url:required("GIVER_MEDIA_WORKER_CALLBACK_URL"),callbackKey,tls:caOut?{ca:caOut}:undefined});
  let direct;
  if(process.env.GIVER_MEDIA_WORKER_DIRECT_ENABLE==="1"){
   if(process.env.GIVER_MEDIA_WORKER_DIRECT_ISOLATION!=="verified")throw Error("Explicit independently verified separate browser TLS host and private mTLS isolation required");
   directKey=await bytes("GIVER_MEDIA_WORKER_DIRECT_TLS_KEY_FILE");
   direct={host:required("GIVER_MEDIA_WORKER_DIRECT_BIND"),port:Number(required("GIVER_MEDIA_WORKER_DIRECT_PORT")),hostname:"listen.joingiver.ca",origin:"https://joingiver.ca",key:directKey,cert:await bytes("GIVER_MEDIA_WORKER_DIRECT_TLS_CERT_FILE")};
  }else if(process.env.GIVER_MEDIA_WORKER_DIRECT_ENABLE&&process.env.GIVER_MEDIA_WORKER_DIRECT_ENABLE!=="0")throw Error("Invalid explicit browser listener enablement");
  worker=await createDurableWorker({root:required("GIVER_MEDIA_WORKER_ROOT"),requestKey,storageKey,authority,monthlyBytes,directMonthlyBytes,encryptedScratch:true,direct,tls:{
   host:required("GIVER_MEDIA_WORKER_BIND"),port:Number(required("GIVER_MEDIA_WORKER_PORT")),peerFingerprint:required("GIVER_MEDIA_WORKER_CLIENT_CERT_SHA256"),key:keyIn,cert:certIn,ca:caIn}});
  await worker.listen();console.log(direct?"Private mutually authenticated and separately gated browser TLS listeners started":"Private mutually authenticated media listener started");
 }finally{requestKey.fill(0);storageKey.fill(0);callbackKey.fill(0);keyIn.fill(0);directKey?.fill(0);}
 let closing=false;
 const stop=async()=>{if(closing)return;closing=true;try{await worker.close();}finally{process.exitCode=0;}};
 process.once("SIGINT",stop);process.once("SIGTERM",stop);
}catch{await worker?.close().catch(()=>{});console.error("Worker startup refused; check approved private deployment configuration");process.exitCode=1;}

