// Synthetic accounts and a purely silent test fixture; no music, third-party audio or external requests.
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {mkdtemp,readdir,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {createRequire} from "node:module";
const dir=await mkdtemp(join(tmpdir(),"giver-room-fixture-")),db=new PGlite(join(dir,"db")),ids={},tokens={};
const members=["artist","listener","reviewer","blocked","privateartist","outsider","ineligible",...Array.from({length:12},(_,i)=>"seat"+i)];
try{
 await db.exec("create table schema_migrations(name text primary key)");
 for(const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",name),"utf8"));await db.query("insert into schema_migrations(name) values($1)",[name]);}
 for(const handle of members){
  ids[handle]=randomUUID();tokens[handle]=randomBytes(32).toString("base64url");
  await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,role,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-only',$4,$5,now()-interval '2 days',$6,now()-interval '1 day')",[ids[handle],handle,handle+"@fixture.invalid",handle==="privateartist"?"approved":"public",handle==="reviewer"?"moderator":"user",handle==="ineligible"?"ineligible":"adult"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[ids[handle],createHash("sha256").update(tokens[handle]).digest("hex")]);
  if(handle!=="outsider")await db.query("insert into cabin_members(cabin_id,user_id) values('music',$1)",[ids[handle]]);
 }
 await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[ids.artist,ids.blocked]);
}finally{await db.close()}
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const base="http://127.0.0.1:"+port,csrf=randomBytes(32).toString("base64url");
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",GIVER_LISTENING_ROOM_ENABLED:"1",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const k of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY","FREE_NEWS_API_KEY"])delete env[k];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="",browser,lateBrowser;app.stdout.on("data",c=>log+=c);app.stderr.on("data",c=>log+=c);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function headers(actor,mutate=false){return{...(actor?{cookie:"nl_session="+tokens[actor]+"; nl_csrf="+csrf}:{}),...(mutate?{origin:base,"sec-fetch-site":"same-origin","x-csrf-token":csrf}:{})}}
async function request(actor,path,method="GET",payload,expected=200,extra={}){
 const res=await fetch(base+path,{method,headers:{...headers(actor,method!=="GET"&&method!=="HEAD"),...(payload?{"content-type":"application/json"}:{}),...extra},body:payload?JSON.stringify(payload):undefined});
 assert.equal(res.status,expected,path+" status");return res;
}
async function json(actor,path,method="GET",payload,expected=200){return (await request(actor,path,method,payload,expected)).json()}
const action=(actor,action,id,status=200)=>json(actor,"/api/listening","POST",{action,id},status);
// A WAV whose samples are all zero is silence, not music or a sound effect.
const sampleBytes=60*8000*2, wav=Buffer.alloc(44+sampleBytes);
wav.write("RIFF",0);wav.writeUInt32LE(36+sampleBytes,4);wav.write("WAVEfmt ",8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write("data",36);wav.writeUInt32LE(sampleBytes,40);
async function upload(actor,rights,expected=201,data=wav,trackTitle="Silent fixture",trackArtist="Fixture Artist"){
 const res=await fetch(base+"/api/listening/upload",{method:"POST",headers:{...headers(actor,true),"content-type":"application/octet-stream","x-giver-song-title":encodeURIComponent(trackTitle),"x-giver-song-artist":encodeURIComponent(trackArtist),"x-giver-song-note":"Synthetic%20test%20only","x-giver-music-rights":rights?"1":"0"},body:data});
 const result=await res.json();assert.equal(res.status,expected,JSON.stringify(result));return result;
}
try{
 let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(base+"/api/health")).ok;if(ready)break}catch{}await sleep(200)}
 assert.ok(ready);
 await json(null,"/api/listening","GET",undefined,401);
 await json("ineligible","/api/listening","GET",undefined,403);
 assert.equal((await json("outsider","/api/listening")).joined,false);
 assert.equal((await json("listener","/api/listening")).tracks.length,0);
 await upload("privateartist",true,403);
 await upload("outsider",true,403);
 await upload("artist",false,400);
 const saved=await upload("artist",true,201);assert.equal(saved.status,"pending");assert.ok(saved.durationMs>=59000&&saved.durationMs<=60500);
 const path="/api/listening/audio/"+saved.id;
 await request("listener",path,"GET",undefined,404);
 await request("listener",path+"?review=1","GET",undefined,404);
 const pending=await json("reviewer","/api/listening");assert.equal(pending.review[0].id,saved.id);
 assert.equal((await json("listener","/api/listening")).review.length,0);
 const pendingHead=await request("reviewer",path+"?review=1","HEAD");assert.equal(pendingHead.headers.get("content-type"),"audio/mpeg");
 await action("listener","approve",saved.id,403);
 // A distinct duration of zero samples tests a second independently approved slot.
 const secondWav=Buffer.from(wav.subarray(0,44+35*8000*2));
 secondWav.writeUInt32LE(secondWav.length-8,4);secondWav.writeUInt32LE(secondWav.length-44,40);
 const second=await upload("seat0",true,201,secondWav,"Second silent fixture","Second fixture artist");
 const secondPath="/api/listening/audio/"+second.id;
 await action("reviewer","approve",saved.id);
 await action("reviewer","approve",second.id);
 const inbox=await json("listener","/api/listening");assert.equal(inbox.current.id,saved.id);assert.equal(inbox.post.cabinId,"music");
 const blocked=await json("blocked","/api/listening");assert.equal(blocked.current,null);assert.ok(blocked.tracks.every(t=>t.id!==saved.id),"Blocked artist never appears in the queue");assert.ok(blocked.tracks.some(t=>t.id===second.id),"Other artists remain visible");
 await request("listener",path,"GET",undefined,404);
 await action("listener","listen");await request("listener",secondPath,"GET",undefined,404);
 const audio=await request("listener",path,"GET",undefined,206,{Range:"bytes=0-1023"});
 assert.equal(audio.headers.get("content-type"),"audio/mpeg");assert.match(audio.headers.get("content-range"),/^bytes 0-1023\//);assert.equal((await audio.arrayBuffer()).byteLength,1024);
 await action("blocked","listen");await request("blocked",path,"GET",undefined,404);
 await action("blocked","leave");
 await json("listener","/api/posts","POST",{body:"Room conversation fixture",replyToId:inbox.post.id},201);
 const chat=await json("listener","/api/listening");assert.ok(chat.replies.some(r=>r.body==="Room conversation fixture"));
 const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
 browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await ctx.addCookies([{name:"nl_session",value:tokens.listener,url:base},{name:"nl_csrf",value:csrf,url:base}]);
 const outside=[];await ctx.route("**/*",r=>{if(new URL(r.request().url()).origin===base)return r.continue();outside.push(r.request().url());return r.abort()});
 const page=await ctx.newPage();await page.goto(base+"/listening");await page.getByRole("heading",{name:"Now playing"}).waitFor();
 assert.equal(await page.locator("audio").count(),0,"No audio before explicit opt-in");
 await page.getByRole("button",{name:"Listen with the room"}).click();
 await page.locator("audio").waitFor({state:"attached"});assert.equal(await page.locator("audio").getAttribute("src"),path);
 await page.waitForFunction(()=>{const a=document.querySelector("audio");return a&&a.readyState>=1&&Number.isFinite(a.duration)},undefined,{timeout:10000});
 if(await page.getByRole("button",{name:"Play with the room",exact:true}).isVisible())await page.getByRole("button",{name:"Play with the room",exact:true}).click();
 await page.waitForFunction(()=>{const a=document.querySelector("audio");return a&&!a.paused&&a.currentTime>0},undefined,{timeout:10000});
 await page.getByText("Room conversation fixture",{exact:true}).waitFor();
 // A second isolated mobile browser joins late; both clocks should converge, not restart.
 lateBrowser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 const lateCtx=await lateBrowser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await lateCtx.addCookies([{name:"nl_session",value:tokens.seat1,url:base},{name:"nl_csrf",value:csrf,url:base}]);
 await lateCtx.route("**/*",r=>{if(new URL(r.request().url()).origin===base)return r.continue();outside.push(r.request().url());return r.abort()});
 const latePage=await lateCtx.newPage();await latePage.goto(base+"/listening");
 await latePage.getByRole("button",{name:"Listen with the room"}).click();
 await latePage.locator("audio").waitFor({state:"attached"});
 assert.equal(await latePage.locator("audio").getAttribute("src"),path);
 await latePage.waitForFunction(()=>{const a=document.querySelector("audio");return a&&a.readyState>=1},undefined,{timeout:10000});
 if(await latePage.getByRole("button",{name:"Play with the room",exact:true}).isVisible())await latePage.getByRole("button",{name:"Play with the room",exact:true}).click();
 await latePage.waitForFunction(()=>{const a=document.querySelector("audio");return a&&!a.paused&&a.currentTime>0},undefined,{timeout:10000});
 const [firstTime,lateTime]=await Promise.all([page.locator("audio").evaluate(a=>a.currentTime),latePage.locator("audio").evaluate(a=>a.currentTime)]);
 assert.ok(Math.abs(firstTime-lateTime)<3,"Late join should synchronize to the same room clock");
 await latePage.getByText("Room conversation fixture",{exact:true}).waitFor();
 // Keep both browsers joined through the automatic next track transition.
 await Promise.all([page,latePage].map(p=>p.waitForFunction(expected=>document.querySelector("audio")?.getAttribute("src")===expected,secondPath,{timeout:75000})));
 for(const p of [page,latePage]){
  await p.waitForFunction(()=>{const a=document.querySelector("audio");return a&&a.readyState>=1},undefined,{timeout:10000});
  if(await p.getByRole("button",{name:"Play with the room",exact:true}).isVisible())await p.getByRole("button",{name:"Play with the room",exact:true}).click();
  await p.waitForFunction(()=>{const a=document.querySelector("audio");return a&&!a.paused&&a.currentTime>0},undefined,{timeout:10000});
 }
 await latePage.getByRole("button",{name:"Leave listening"}).click();await latePage.locator("audio").waitFor({state:"detached"});
 await lateCtx.close();await lateBrowser.close();lateBrowser=undefined;
 assert.equal(outside.length,0,"No external audio or tracking requests");
 await page.getByRole("button",{name:"Leave listening"}).click();await page.locator("audio").waitFor({state:"detached"});
 await ctx.close();
 for(let i=0;i<12;i++)await action("seat"+i,"listen");
 await action("listener","listen",undefined,429);
 for(let i=0;i<12;i++)await action("seat"+i,"leave");
 await action("listener","listen");await action("seat0","withdraw",second.id);await action("artist","withdraw",saved.id);
 await request("listener",secondPath,"GET",undefined,404);await request("listener",path,"GET",undefined,404);
 assert.equal((await json("listener","/api/listening")).current,null);
 console.log("Listening room passed real synthetic API/mobile tests: rights confirmation, moderation, privacy, range access, explicit opt-in, synchronized late join, automatic track advance, room conversation, capacity and withdrawal.");
}catch(err){console.error(log.slice(-5000));throw err}
finally{if(lateBrowser)await lateBrowser.close();if(browser)await browser.close();app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),sleep(2000)]);if(app.exitCode===null)app.kill("SIGKILL");await rm(dir,{recursive:true,force:true})}
