// Explicit separate TLS-only browser media listener. No access to private job routes.
import { createServer } from "node:https";
import { X509Certificate,createHash,randomBytes,randomUUID } from "node:crypto";
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HEX=/^[a-f0-9]{64}$/,COOKIE="__Host-giver-podcast-listen",MAX_AGE=3900,MiB=1048576;
const shape=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys.split(",").sort().join(",");
function rangeFor(range,length){
 if(range===null)return {start:0,end:length-1,status:200};
 if(typeof range!=="string"||range.length>64)return null;
 const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||(!m[1]&&!m[2]))return null;
 const a=m[1]?Number(m[1]):null,b=m[2]?Number(m[2]):null;
 if(a!==null&&(!Number.isSafeInteger(a)||a<0||a>=length)||b!==null&&(!Number.isSafeInteger(b)||b<0))return null;
 const start=a===null?Math.max(0,length-b):a,end=a===null?length-1:b===null?length-1:Math.min(length-1,b);
 return start<=end?{start,end,status:206}:null;
}
function readCookie(req){
 const raw=req.headers.cookie;if(raw===undefined)return null;
 // The dedicated host has no other cookie. Refuse unexpected cookies rather than forwarding them.
 if(typeof raw!=="string"||!raw.startsWith(COOKIE+"="))return false;
 const value=raw.slice(COOKIE.length+1);return HEX.test(value)?value:false;
}
function callbackScope(id,op,capability,extras={}){return {op,id,capability,...extras};}
function digest(value){return createHash("sha256").update(value).digest("hex");}
function rawCount(req,name){let n=0;for(let i=0;i<req.rawHeaders.length;i+=2)if(req.rawHeaders[i].toLowerCase()===name)n++;return n;}
function single(req,name){return rawCount(req,name)<=1&&typeof req.headers[name]!=="object";}
function write(res,bytes){return new Promise((resolve,reject)=>{
 if(res.destroyed||res.writableEnded)return reject(Error("Playback closed"));
 let done=false;const finish=err=>{if(done)return;done=true;clearTimeout(timer);res.off("close",closed);err?reject(err):resolve();};
 const closed=()=>finish(Error("Playback closed")),timer=setTimeout(()=>{res.destroy();finish(Error("Playback stalled"));},10_000);
 res.once("close",closed);res.write(bytes,err=>finish(err));
});}
export function validateDirectConfig(direct,fixture,tls){
 if(!direct||typeof direct!=="object"||!direct.key||!direct.cert||typeof direct.host!=="string"||!direct.host||!Number.isInteger(direct.port)||direct.port<0||direct.port>65535)throw Error("Explicit browser TLS configuration required");
 const test=fixture===true||fixture==="mtls";
 if(test){
  const origin=new URL(direct.origin),loopback=origin.hostname==="127.0.0.1",synthetic=origin.hostname==="giver.localhost";
  if(direct.host!=="127.0.0.1"||origin.protocol!=="https:"||!origin.port||origin.origin!==direct.origin||!(loopback&&direct.hostname==="127.0.0.1"||synthetic&&direct.hostname==="listen.giver.localhost"))throw Error("Direct fixture must be exact local TLS origins");
 }else if(fixture!==false||direct.origin!=="https://joingiver.ca"||direct.hostname!=="listen.joingiver.ca"||direct.port!==443||tls?.port!==8443)throw Error("Exact canonical browser TLS hostname and origin required");
 if(tls?.port&&tls.port===direct.port||tls?.key&&Buffer.from(tls.key).equals(Buffer.from(direct.key))||tls?.cert&&Buffer.from(tls.cert).equals(Buffer.from(direct.cert)))throw Error("Browser listener requires distinct private endpoint port and TLS material");
 const cert=new X509Certificate(direct.cert);if(direct.hostname==="127.0.0.1"?!cert.checkIP(direct.hostname):!cert.checkHost(direct.hostname,{wildcards:false,subject:"never"}))throw Error("Browser TLS certificate hostname mismatch");
 return test;
}
export function createDirectListener({direct,test,available,authority,allow,asset,read,reserve}){
 let server,active=0,minute=Date.now(),attempts=0,closing;
 const base={"cache-control":"private, no-store, no-transform","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-site","x-robots-tag":"noindex, nofollow","referrer-policy":"no-referrer","vary":"Origin","content-security-policy":"default-src 'none'","strict-transport-security":"max-age=31536000"};
 const cors={"access-control-allow-origin":direct.origin,"access-control-allow-credentials":"true","access-control-expose-headers":"Accept-Ranges, Content-Length, Content-Range"};
 const expectedHost=()=>test?direct.hostname+":"+server.address().port:direct.hostname;
 function reply(res,status,permitted=false,extra={}){if(res.headersSent){res.destroy();return;}res.writeHead(status,{...base,...(permitted?cors:{}),...extra});res.end();}
 function current(req,res){return available()&&!req.aborted&&!res.destroyed&&!res.writableEnded;}
 function admitted(req){
  const host=req.headers.host;return (direct.hostname==="127.0.0.1"||req.socket.servername===direct.hostname)&&single(req,"host")&&single(req,"origin")&&single(req,"sec-fetch-site")&&single(req,"sec-fetch-mode")&&single(req,"sec-fetch-dest")&&
  (host===expectedHost()||!test&&host===direct.hostname+":443")&&req.headers.origin===direct.origin&&req.headers["sec-fetch-site"]==="same-site"&&req.headers["sec-fetch-mode"]==="cors"&&
  !req.headers.authorization&&!req.headers["proxy-authorization"]&&!req.headers["x-giver-worker-auth"]&&!req.headers["x-giver-worker-capability"];
 }
 async function handle(req,res){
  let tracked=false;
  try{
   if(!available()||!admitted(req))return reply(res,404);
   const bootstrap=req.url==="/v1/play/bootstrap",match=/^\/v1\/play\/([a-f0-9-]+)$/.exec(req.url??""),id=match?.[1];
   if(!bootstrap&&(!id||!ID.test(id)))return reply(res,404,true);
   const cookie=readCookie(req);if(cookie===false||!single(req,"cookie")||!single(req,"content-length")||!single(req,"content-type")||!single(req,"range")||req.headers["transfer-encoding"])return reply(res,404,true);
   const mode=req.headers["sec-fetch-dest"];
   if(req.method==="OPTIONS"){
    if(mode!=="empty")return reply(res,404,true);
    const requested=req.headers["access-control-request-method"],raw=req.headers["access-control-request-headers"]??"";
    if(typeof raw!=="string"||!single(req,"access-control-request-method")||!single(req,"access-control-request-headers")||!(bootstrap?requested==="POST":["GET","HEAD"].includes(requested)))return reply(res,404,true);
    const headers=raw?raw.split(",").map(x=>x.trim().toLowerCase()):[];
    if(headers.some(x=>!(bootstrap?["content-type"]:["range"]).includes(x)))return reply(res,404,true);
    return reply(res,204,true,{"access-control-allow-methods":bootstrap?"POST":"GET, HEAD","access-control-allow-headers":bootstrap?"Content-Type":"Range","access-control-max-age":"0"});
   }
   if(Date.now()-minute>=60_000){minute=Date.now();attempts=0;}
   // Global bounded admission, no IP/user tracking or persistent browser session store.
   if(active>=4||attempts>=180)return reply(res,429,true,{"retry-after":"10"});active++;attempts++;tracked=true;
   if(bootstrap){
    if(req.method!=="POST"||mode!=="empty"||req.headers["content-type"]!=="application/json"||req.headers.range||!/^[1-9]\d{0,2}$/.test(req.headers["content-length"]??"")||Number(req.headers["content-length"])>256)return reply(res,404,true);
    let size=0,parts=[];for await(const data of req){size+=data.length;if(size>256)throw Error("Invalid bootstrap");parts.push(data);}
    if(size!==Number(req.headers["content-length"]))return reply(res,404,true);
    const b=JSON.parse(Buffer.concat(parts).toString("utf8"));if(!shape(b,"playId,token")||typeof b.playId!=="string"||!ID.test(b.playId)||typeof b.token!=="string"||!HEX.test(b.token)||!current(req,res))return reply(res,404,true);
    const value=cookie??randomBytes(32).toString("hex");
    if(!await allow(callbackScope(b.playId,"direct-bootstrap",b.token,{cookieHash:digest(value)}))||!current(req,res))return reply(res,404,true);
    // Do not expose the cookie, bootstrap token, or object ID to browser script.
    return reply(res,204,true,{"set-cookie":COOKIE+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+MAX_AGE});
   }
   if(!["GET","HEAD"].includes(req.method)||!["audio","empty"].includes(mode)||!cookie||req.headers["content-type"]||req.headers["content-length"]&&req.headers["content-length"]!=="0")return reply(res,404,true);
   const range=req.headers.range??null;
   if(req.method==="HEAD"&&range!==null||range!==null&&(typeof range!=="string"||range.length>64||!/^bytes=\d*-\d*$/.test(range)))return reply(res,404,true);
   const capability=digest(cookie),requestId=randomUUID();
   const opened=await authority(callbackScope(id,"direct-open",capability,{requestId,method:req.method,range}));
   if(!current(req,res)||!shape(opened,"allowed,objectId,length,start,end,count,status")||opened.allowed!==true||typeof opened.objectId!=="string"||!ID.test(opened.objectId)||!Number.isSafeInteger(opened.length)||opened.length<1||opened.length>24*MiB)return reply(res,404,true);
   const {objectId,length,start,end,count,status}=opened;
   const head=req.method==="HEAD",expected=head?{start:null,end:null,status:200}:rangeFor(range,length);
   if(!expected||start!==expected.start||end!==expected.end||status!==expected.status||count!==(head?0:end-start+1))return reply(res,404,true);
   const meta=await asset(objectId);if(!meta||meta.length!==length||!current(req,res))return reply(res,404,true);
   const headers={...base,...cors,"content-type":"audio/mpeg","content-disposition":'inline; filename="episode.mp3"',"accept-ranges":"bytes","content-length":head?length:count,...(status===206?{"content-range":"bytes "+start+"-"+end+"/"+length}:{})};
   if(head){
    const scope=callbackScope(id,"direct-head",capability,{requestId,objectId});
    if(!await allow(scope)||!await asset(objectId)||!await allow(scope)||!await asset(objectId)||!current(req,res))return reply(res,404,true);
    res.writeHead(200,headers);return res.end();
   }
   for(let offset=start;offset<=end;offset+=MiB){
    const last=Math.min(end,offset+MiB-1),scope=callbackScope(id,"direct-range",capability,{requestId,start:offset,end:last,objectId});
    if(!current(req,res)||!await allow(scope)||!await reserve(last-offset+1)||!current(req,res))return reply(res,404,true);
    const checked=await asset(objectId);if(!checked||checked.length!==length)return reply(res,404,true);
    const chunk=await read(objectId,checked,offset,last);
    if(chunk.length!==last-offset+1||!await allow(scope)||!await asset(objectId)||!current(req,res))return reply(res,404,true);
    if(!res.headersSent)res.writeHead(status,headers);
    await write(res,chunk); // A future denial closes the stream; previously delivered bytes cannot be recalled.
   }
   if(current(req,res))res.end();
  }catch{if(!res.destroyed)reply(res,404,true);}
  finally{if(tracked)active--;}
 }
 server=createServer({key:direct.key,cert:direct.cert,minVersion:"TLSv1.2",requestCert:false,rejectUnauthorized:true,maxHeaderSize:8192,headersTimeout:10_000,requestTimeout:15_000,handshakeTimeout:10_000},handle);
 server.maxConnections=12;server.keepAliveTimeout=3000;server.setTimeout(20_000,socket=>socket.destroy());
 return {server,async listen(){await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(direct.port,direct.host,resolve);});},origin(){return test?"https://"+expectedHost():"https://"+direct.hostname;},async close(){if(!closing)closing=new Promise(resolve=>{server.close(()=>resolve());server.closeAllConnections();});await closing;}};
}
