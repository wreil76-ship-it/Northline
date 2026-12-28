// Synthetic CA and certificates, local-only mTLS transport proof. No real provider credentials.
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash, createHmac, X509Certificate } from "node:crypto";
import { createServer as httpsServer, request as httpsRequest } from "node:https";
import { createServer as tcpServer } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDurableWorker, createWorkerAuthority, durableHeaders } from "./durable.mjs";
const exec=promisify(execFile), root=await mkdtemp(join(tmpdir(),"giver-mtls-proof-")),key=randomBytes(32),callbackKey=randomBytes(32),storage=randomBytes(32),capability=randomBytes(32).toString("hex");
let worker,authorityServer;
async function openssl(args){await exec("openssl",args,{cwd:root,maxBuffer:65536});}
async function certificate(name,usage){
 await openssl(["req","-newkey","rsa:2048","-nodes","-keyout",name+".key","-out",name+".csr","-subj","/CN="+name]);
 await writeFile(join(root,name+".ext"),"basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage="+usage+"\nsubjectAltName=IP:127.0.0.1\n");
 await openssl(["x509","-req","-days","1","-in",name+".csr","-CA","ca.pem","-CAkey","ca.key","-CAcreateserial","-out",name+".pem","-extfile",name+".ext"]);
 return {key:await readFile(join(root,name+".key")),cert:await readFile(join(root,name+".pem"))};
}
const pin=cert=>new X509Certificate(cert).fingerprint256.replaceAll(":","").toLowerCase();
try{
 await openssl(["req","-x509","-newkey","rsa:2048","-nodes","-keyout","ca.key","-out","ca.pem","-days","1","-subj","/CN=synthetic-only-ca","-addext","basicConstraints=critical,CA:TRUE"]);
 const ca=await readFile(join(root,"ca.pem")),workerServer=await certificate("worker-server","serverAuth"),canonicalServer=await certificate("canonical-server","serverAuth"),canonicalClient=await certificate("canonical-client","clientAuth"),workerClient=await certificate("worker-client","clientAuth"),wrongClient=await certificate("wrong-client","clientAuth");
 let verifiedCallbacks=0;
 authorityServer=httpsServer({...canonicalServer,ca,requestCert:true,rejectUnauthorized:true,minVersion:"TLSv1.2"},async(req,res)=>{
  try{assert.equal(req.socket.authorized,true);assert.equal(req.socket.getPeerCertificate().fingerprint256.replaceAll(":","").toLowerCase(),pin(workerClient.cert));
  const chunks=[];for await(const b of req)chunks.push(b);const body=Buffer.concat(chunks),digest=createHash("sha256").update(body).digest("hex"),time=req.headers["x-giver-worker-time"],nonce=req.headers["x-giver-worker-nonce"];
  assert.equal(req.method,"POST");assert.equal(req.url,"/api/internal/podcast-worker/admission");assert.equal(req.headers["x-giver-worker-auth"],createHmac("sha256",callbackKey).update(JSON.stringify(["POST",req.url,time,nonce,digest])).digest("hex"));
  assert.equal(req.headers.cookie,undefined);assert.equal(req.headers.authorization,undefined);assert.equal(JSON.parse(body).capability,capability);verifiedCallbacks++;
  res.writeHead(200,{"content-type":"application/json"});res.end('{"allowed":true}');
  }catch{res.writeHead(403);res.end();}
 });
 await new Promise(r=>authorityServer.listen(0,"127.0.0.1",r));
 const addr=authorityServer.address();
 assert.throws(()=>createWorkerAuthority({url:"https://example.invalid/api/internal/podcast-worker/admission",callbackKey,tls:{...workerClient,ca}}),/Exact canonical authority/);
 const authority=createWorkerAuthority({url:"https://127.0.0.1:"+addr.port+"/api/internal/podcast-worker/admission",callbackKey,tls:{...workerClient,ca},fixture:"mtls"});
 workerClient.key.fill(0); // caller may release source key buffer; adapter owns its own private copy
 const probe=tcpServer();await new Promise(r=>probe.listen(0,"127.0.0.1",r));const port=probe.address().port;await new Promise(r=>probe.close(r));
 // Synthetic local-only transport exercise. This does not verify real host disk encryption.
 worker=await createDurableWorker({root:join(root,"storage"),requestKey:key,storageKey:storage,authority,fixture:"mtls",encryptedScratch:true,tls:{...workerServer,ca,host:"127.0.0.1",port,peerFingerprint:pin(canonicalClient.cert)}});
 await worker.listen();
 const path="/v1/jobs/"+randomUUID();
 async function invoke(client){
  return new Promise((resolve,reject)=>{const req=httpsRequest("https://127.0.0.1:"+port+path,{method:"GET",headers:durableHeaders(key,"GET",path,{capability}),ca,rejectUnauthorized:true,agent:false,...(client??{})},res=>{res.resume();res.on("end",()=>resolve(res.statusCode));});req.on("error",reject);req.end();});
 }
 assert.equal(await invoke(canonicalClient),404,"Correct identity and HMAC reach real callback before unknown job response");assert.equal(verifiedCallbacks,1);
 assert.equal(await invoke(wrongClient),403,"Different valid client cert must fail fingerprint pin");assert.equal(verifiedCallbacks,1);
 await assert.rejects(invoke(null));assert.equal(verifiedCallbacks,1);
 console.log("PASS: local synthetic mTLS on both legs, exact callback HMAC, caller key-buffer cleanup, invalid peer pin and absent client certificate denied.");
}finally{await worker?.close();if(authorityServer)await new Promise(r=>authorityServer.close(r));await rm(root,{recursive:true,force:true});}

