// Isolated local server(s), synthetic accounts, no live YouTube requests.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
const dir = await mkdtemp(join(tmpdir(), "giver-youtube-test-"));
const mock = join(dir, "mock.mjs"), calls = join(dir, "requests.ndjson");
const server = createServer();
await new Promise(done => server.listen(0, "127.0.0.1", done));
const port = server.address().port;
await new Promise(done => server.close(done));
const base = "http://127.0.0.1:" + port;
const sleep = ms => new Promise(done => setTimeout(done, ms));
const syntheticKey = "synthetic-youtube-test-key";
await writeFile(mock, `
import { appendFile } from "node:fs/promises";
const realFetch=globalThis.fetch;
globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
  if(url.hostname==="youtube.googleapis.com" && url.pathname==="/youtube/v3/videos") {
    const headers=new Headers(init.headers);
    const id=url.searchParams.get("id");
    if(!/^[A-Za-z0-9_-]{11}$/.test(id) || url.searchParams.size!==3 ||
       url.searchParams.get("part")!=="id,status,contentDetails" ||
       url.searchParams.get("fields")!=="items(id,status(uploadStatus,privacyStatus,embeddable,madeForKids),contentDetails(duration,contentRating(ytRating)))" ||
       headers.get("x-goog-api-key")!==${JSON.stringify(syntheticKey)} ||
       Array.from(headers.keys()).some(k=>!["accept","x-goog-api-key"].includes(k)) ||
       init.redirect!=="error" || init.cache!=="no-store") throw Error("Mock rejected unsafe request");
    await appendFile(${JSON.stringify(calls)},JSON.stringify({id})+"\\n");
    const item={id,status:{uploadStatus:"processed",privacyStatus:"public",embeddable:true,madeForKids:false},contentDetails:{duration:"PT30S"}};
    switch(id[0]){
      case "M": item.status.madeForKids=true;break;
      case "K": delete item.status.madeForKids;break;
      case "F": item.status.madeForKids="false";break;
      case "E": item.status.embeddable=false;break;
      case "D": item.status.uploadStatus="deleted";break;
      case "P": item.status.privacyStatus="private";break;
      case "A": item.contentDetails.contentRating={ytRating:"ytAgeRestricted"};break;
      case "U": item.contentDetails.contentRating={ytRating:"unknown"};break;
      case "R": item.contentDetails.contentRating=null;break;
      case "N": delete item.contentDetails;break;
      case "X": item.id="XXXXXXXXXXX";break;
      case "Z": return Response.json({items:[]});
      case "Q": return Response.json({error:{message:"quotaExceeded"}},{status:403});
      case "T": throw new Error("Synthetic network failure");
      case "B": return new Response("not JSON");
      case "L": return new Response("x".repeat(20_000));
      case "S": return Response.json({items:[item,item]});
      case "W": item.status.privacyStatus="unlisted";break;
    }
    return Response.json({items:[item]});
  }
  if(/youtube|googleapis/i.test(url.hostname))throw Error("Mock rejected unexpected provider");
  return realFetch(input,init);
};
`);
let proc, logs="";
async function stop(){
  if(!proc)return;
  if(proc.exitCode===null){
    proc.kill("SIGTERM");
    await Promise.race([new Promise(done=>proc.once("exit",done)),sleep(3000)]);
    if(proc.exitCode===null){
      proc.kill("SIGKILL");
      await Promise.race([new Promise(done=>proc.once("exit",done)),sleep(1500)]);
    }
  }
  proc=undefined;
}
async function start(config){
  const env={...process.env,NODE_ENV:"development",DATA_DIR:dir,NEXT_TELEMETRY_DISABLED:"1",
    YOUTUBE_EMBEDS_ENABLED:"0",YOUTUBE_DATA_API_KEY:"",YOUTUBE_ADULT_MEMBER_IDS:"",YOUTUBE_DAILY_LOOKUP_LIMIT:"18",
    NODE_OPTIONS:"--import="+pathToFileURL(mock).href,...config};
  for(const k of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","TRUST_PROXY"])delete env[k];
  proc=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"dev","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
  proc.stdout.on("data",c=>logs+=c);
  proc.stderr.on("data",c=>logs+=c);
  for(let i=0;i<120;i++){
    try{if((await fetch(base+"/api/health")).ok)return;}catch{}
    if(proc.exitCode!==null)throw Error("Local server exited");
    await sleep(250);
  }
  throw Error("Local server unavailable");
}
async function request(jar,path,{body,expected=200,site="same-origin"}={}){
  const headers={origin:base,"sec-fetch-site":site,cookie:[...jar].map(pair=>pair.join("=")).join("; ")};
  if(body){headers["content-type"]="application/json";headers["x-csrf-token"]=decodeURIComponent(jar.get("nl_csrf")??"");}
  const response=await fetch(base+path,{headers,method:body?"POST":"GET",body:body&&JSON.stringify(body)});
  for(const c of response.headers.getSetCookie()){
    const p=c.split(";")[0],i=p.indexOf("=");jar.set(p.slice(0,i),p.slice(i+1));
  }
  const data=await response.json();
  assert.equal(response.status,expected,path);
  if(path.startsWith("/api/youtube/"))assert.match(response.headers.get("cache-control"),/no-store/);
  return data;
}
async function signup(handle){
  const jar=new Map();
  await request(jar,"/api/auth/signup",{body:{handle,displayName:handle,email:handle+"@giver.test",password:"Synthetic-Test123"}});
  return {id:(await request(jar,"/api/me")).user.id,jar};
}
const allCalls=async()=>{try{return (await readFile(calls,"utf8")).trim().split("\n").filter(Boolean).map(JSON.parse)}catch(e){if(e.code==="ENOENT")return [];throw e;}};
const eligible=(member,id,opts)=>request(member.jar,"/api/youtube/eligibility?id="+id,opts);
const denied=(result,id)=>assert.deepEqual(result,{id,permitted:false,madeForKids:null,embeddable:null,ageRestricted:null});
try{
  await start({});
  const adult=await signup("adultpilot"), unknown=await signup("unknownpilot");
  const id="GoodVideo01";
  await request(new Map(),"/api/youtube/config",{expected:401});
  assert.equal((await request(adult.jar,"/api/youtube/config")).enabled,false);
  denied(await eligible(adult,id),id);
  assert.equal((await allCalls()).length,0);
  await stop();
  // Explicit enable and allowlist without credential still fails closed.
  await start({YOUTUBE_EMBEDS_ENABLED:"1",YOUTUBE_ADULT_MEMBER_IDS:adult.id});
  assert.equal((await request(adult.jar,"/api/youtube/config")).enabled,false);
  denied(await eligible(adult,id),id);
  assert.equal((await allCalls()).length,0);
  await stop();
  await start({YOUTUBE_EMBEDS_ENABLED:"1",YOUTUBE_DATA_API_KEY:syntheticKey,YOUTUBE_ADULT_MEMBER_IDS:adult.id});
  assert.equal((await request(adult.jar,"/api/youtube/config")).enabled,true);
  assert.equal((await request(unknown.jar,"/api/youtube/config")).enabled,false);
  denied(await eligible(unknown,id),id);
  assert.equal((await allCalls()).length,0);
  await request(new Map(),"/api/youtube/eligibility?id="+id,{expected:401});
  await eligible(adult,id,{site:"cross-site",expected:403});
  await eligible(adult,"https%3A%2F%2Fevil.test",{expected:400});
  await eligible(adult,id+"%0A",{expected:400});
  await eligible(adult,id+"&id="+id,{expected:400});
  await eligible(adult,id+"&url=https%3A%2F%2Fevil.test",{expected:400});
  assert.equal((await allCalls()).length,0);
  const good={id,permitted:true,madeForKids:false,embeddable:true,ageRestricted:false};
  // Two simultaneous eligibility checks use one provider request.
  for(const r of await Promise.all([eligible(adult,id),eligible(adult,id)]))assert.deepEqual(r,good);
  assert.deepEqual(await eligible(adult,id),good);
  assert.equal((await allCalls()).length,1);
  for(const prefix of ["M","K","F","E","D","P","A","U","R","N","X","Z","Q","T","B","L","S"]){
    const id=prefix+"1234567890";
    denied(await eligible(adult,id),id);
  }
  assert.equal((await allCalls()).length,18);
  // 18 provider calls exactly are admitted. A new, otherwise eligible ID
  // is denied by the rolling budget without another provider fetch.
  denied(await eligible(adult,"W1234567890"),"W1234567890");
  assert.equal((await allCalls()).length,18);
  denied(await eligible(unknown,id),id); // must not reveal positive cache
  await request(adult.jar,"/api/auth/logout",{body:{}});
  await eligible(adult,id,{expected:401});
  console.log("YouTube mock API checks passed: explicitly enabled adult only; provider errors and content restrictions fail closed; shared cache and quota; no real requests.");
}catch(error){
  console.error(error.message);
  // Local test logs only, scrub credentials and synthetic addresses.
  console.error(logs.split("\n").filter(line=>/error|failed|ready/i.test(line)&&!line.includes(syntheticKey)&&!line.includes("@giver.test")).slice(-15).join("\n"));
  process.exitCode=1;
}finally{await stop();await rm(dir,{recursive:true,force:true});}
