// Isolated synthetic users and silent audio only. No external content, credentials or network services.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash } from "node:crypto";
import { mkdtemp,readdir,readFile,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn,execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { encodePodcast,PODCAST_LIMITS } from "../src/lib/podcast-input.ts";
import { hashPassword } from "../src/lib/crypto.ts";
const browserDriver=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=browserDriver("playwright");
const dir=await mkdtemp(join(tmpdir(),"giver-podcast-test-")),users={};
const pw=randomBytes(14).toString("base64url")+"A1",hash=await hashPassword(pw);
let db=new PGlite(join(dir,"db"));
try{
 await db.exec("create table schema_migrations(name text primary key)");
 for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations values($1)",[f]);}
 for(const key of ["owner","backup","mod","listener","blocked","muted","young","reporter"]){
  const id=randomUUID(),handle="pod"+key,token=randomBytes(32).toString("base64url");users[key]={id,handle,token,jar:new Map([["nl_session",token]])};
  await db.query("insert into users(id,handle,display_name,email,password_hash,role,age_band,age_declared_at) values($1,$2,$3,$4,$5,$6,$7,now())",[id,handle,"Synthetic "+key,handle+"@fixture.invalid",hash,key==="mod"?"moderator":"user",key==="young"?"ineligible":"adult"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
 }
}finally{await db.close();}
const silentPath=join(dir,"silent.wav"),corruptPath=join(dir,"invalid.mp3");
execFileSync("ffmpeg",["-nostdin","-v","error","-f","lavfi","-i","anullsrc=r=24000:cl=mono","-t","2","-c:a","pcm_s16le","-metadata","artist=SYNTHETIC_PRIVATE_MARKER","-metadata","comment=SYNTHETIC_PRIVATE_LOCATION",silentPath]);
await writeFile(corruptPath,"synthetic invalid audio");const silent=await readFile(silentPath);
await assert.rejects(encodePodcast(new Request("http://localhost",{method:"PUT",body:silent,headers:{"content-length":String(PODCAST_LIMITS.inputBytes+1)}})),e=>e.status===413);
let chunks=0;const oversized=new ReadableStream({pull(c){if(chunks++>=21)c.close();else c.enqueue(new Uint8Array(1024*1024));}});
await assert.rejects(encodePodcast(new Request("http://localhost",{method:"PUT",body:oversized,duplex:"half"})),e=>e.status===413);
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:"podowner,podbackup",GIVER_PODCAST_UPLOAD_HANDLES:"podowner,podlistener",GIVER_PODCASTS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_MEDIA_REVIEW_ENABLED:"1"};
for(const key of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY","GIVER_PODCAST_INPUT_MIB","GIVER_PODCAST_MAX_SECONDS","GIVER_PODCAST_OUTPUT_MIB"])delete env[key];
let app,browser,log="";const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function start(){app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);for(let n=0;n<100;n++){try{if((await fetch(base+"/api/health")).ok)return;}catch{}await delay(200);}throw Error("Synthetic server not ready: "+log.slice(-1000));}
async function stop(){if(app?.exitCode===null){app.kill("SIGTERM");await new Promise(r=>app.once("exit",r));}}
async function call(who,path,method="GET",payload,extra={}){
 const jar=who?.jar??new Map(),headers=new Headers({cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin",...extra});
 if(method!=="GET"&&method!=="HEAD"&&!headers.has("x-csrf-token"))headers.set("x-csrf-token",decodeURIComponent(jar.get("nl_csrf")??""));
 let body;if(payload!==undefined){if(Buffer.isBuffer(payload)){body=payload;headers.set("content-type","application/octet-stream");}else{headers.set("content-type","application/json");body=JSON.stringify(payload);}}
 const r=await fetch(base+path,{method,headers,body});for(const c of r.headers.getSetCookie()){const part=c.split(";")[0],i=part.indexOf("=");jar.set(part.slice(0,i),part.slice(i+1));}return r;
}
async function json(who,path,method="GET",body,expected=200){const r=await call(who,path,method,body),data=await r.json();assert.equal(r.status,expected,method+" "+path+" "+JSON.stringify(data).slice(0,300));return data;}
const api="/api/podcasts",review=api+"/review", audio=(id,mode="ordinary",r=null)=>api+"/audio/"+id+"?mode="+mode+(r?"&report="+r:"");
const {owner,backup,mod,listener,blocked,muted,young,reporter}=users;
async function upload(who,id,bytes,status=201,rights=true){const r=await call(who,api+"/upload/"+id,"PUT",bytes,rights?{"x-giver-podcast-rights":"original-spoken-audio-authorized"}:{});assert.equal(r.status,status,await r.text());}
async function context(who){const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});await ctx.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());await ctx.addCookies([...who.jar].map(([name,value])=>({name,value:decodeURIComponent(value),url:base})));return ctx;}
async function setBudget(global,member=0){await stop();db=new PGlite(join(dir,"db"));try{const month=new Date().toISOString().slice(0,7);await db.query("delete from podcast_bandwidth_month");await db.query("insert into podcast_bandwidth_month(month,bytes) values($1,$2)",[month,global]);await db.query("insert into podcast_bandwidth_member(month,member_hash,bytes) values($1,$2,$3)",[month,createHash("sha256").update("giver-podcast-budget-v1:"+listener.id).digest("hex"),member]);}finally{await db.close();}await start();}
try{
 await start();for(const who of Object.values(users))await json(who,"/api/me");
 const readiness=await call(owner,"/admin/podcast-readiness");assert.equal(readiness.status,200);const readinessHtml=await readiness.text();assert.match(readinessHtml,/Hosting flag:/);assert.match(readinessHtml,/Data volume free/);assert.match(readinessHtml,/Current resource checks:/);assert.match(readiness.headers.get("cache-control")??"",/no-store|private/);for(const who of [listener,mod,null]){const denied=await call(who,"/admin/podcast-readiness");assert.doesNotMatch(await denied.text(),/Data volume free|Current resource checks:/);assert.equal((await call(who,"/api/admin/podcast-readiness")).status,who?403:401);}
 const summary=await json(owner,"/api/admin/podcast-readiness");assert.equal(summary.enabled,false);assert.equal(summary.ready,true);assert.ok(summary.dataFreeBytes>=656*1048576);assert.ok(summary.tempFreeBytes>=284*1048576);assert.ok(summary.memoryAvailableBytes>=256*1048576);
 assert.equal((await json(owner,api+"?config=1")).enabled,false);await json(owner,api,"POST",{action:"create_show",title:"Synthetic show",description:"Fixture"},400);
 assert.equal((await call(null,audio(randomUUID()))).status,404);
 await stop();env.GIVER_PODCASTS_ENABLED="1";await start();
 assert.equal((await call(null,api)).status,401);assert.equal((await call(young,api)).status,403);
 assert.equal((await json(listener,api+"?mine=1")).canUpload,false,"Non-admin cannot upload even if in allowlist");
 await json(listener,api,"POST",{action:"create_show",title:"Synthetic unauthorized",description:""},400);
 const csrf=await call(owner,api,"POST",{action:"create_show",title:"Synthetic",description:""},{"x-csrf-token":"wrong"});assert.equal(csrf.status,403);
 await json(owner,api,"POST",{action:"create_show",title:"name@example.invalid",description:""},400);
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"]});
 const studioCtx=await context(owner),studio=await studioCtx.newPage();await studio.goto(base+"/podcasts/manage");
 await studio.getByLabel("Show title").fill("Synthetic Podcast");await studio.getByLabel("Show description").fill("Original voice-free fixture");await studio.getByRole("button",{name:"Create show",exact:true}).click();
 await studio.getByLabel("Episode title").fill("First silent episode");await studio.getByLabel("Episode description").fill("Synthetic silent fixture");
 const uploadButton=studio.getByRole("button",{name:"Upload recording for review"});await studio.getByLabel("Recording file").setInputFiles(silentPath);assert.equal(await uploadButton.isEnabled(),false,"Attestation required");
 await studio.getByLabel("I own or am authorized to publish this original spoken recording",{exact:false}).check();
 const done=studio.waitForResponse(r=>r.url().includes("/api/podcasts/upload/")&&r.request().method()==="PUT");await uploadButton.click();assert.equal((await done).status(),201);
 await studio.getByText("Episode stored on Giv’er and submitted for independent review.").waitFor();await studioCtx.close();
 let mine=await json(owner,api+"?mine=1"),show=mine.shows[0].id,episode=mine.episodes[0].id;
 assert.equal(mine.episodes[0].status,"pending");assert.equal((await json(listener,api)).shows.length,0);assert.equal((await call(listener,audio(episode))).status,404);
 assert.equal((await json(owner,review)).episodes.length,0);await json(owner,review,"POST",{id:episode,action:"approve",confirmed:true},404);
 assert.equal((await call(listener,audio(episode,"review"))).status,404);
 const modCtx=await context(mod),moderation=await modCtx.newPage();await moderation.goto(base+"/podcasts/review");
 await moderation.getByRole("heading",{name:"First silent episode"}).waitFor();let audioRequests=0;moderation.on("request",r=>{if(r.url().includes("/api/podcasts/audio/"))audioRequests++;});await delay(200);assert.equal(audioRequests,0);
 const preview=moderation.waitForResponse(r=>r.url().includes("/api/podcasts/audio/"));await moderation.getByRole("button",{name:"▶ Play episode"}).click();assert.ok([200,206].includes((await preview).status()));
 await moderation.getByRole("button",{name:"Close player"}).click();await moderation.getByLabel("I have reviewed this exact recording",{exact:false}).check();await moderation.getByRole("button",{name:"Approve episode"}).click();await moderation.getByText("No independently reviewable episodes.").waitFor();await modCtx.close();
 assert.equal((await json(listener,api)).shows[0].id,show);
 const listenerCtx=await context(listener),page=await listenerCtx.newPage();let reads=0;page.on("request",r=>{if(r.url().includes("/api/podcasts/audio/"))reads++;});await page.goto(base+"/podcasts/"+show);
 await page.getByRole("heading",{name:"First silent episode"}).waitFor();await delay(250);assert.equal(reads,0,"No automatic audio request");
 const played=page.waitForResponse(r=>r.url().includes("/api/podcasts/audio/"));await page.getByRole("button",{name:"▶ Play episode"}).click();const playResult=await played;assert.ok([200,206].includes(playResult.status()));assert.match(playResult.headers()["cache-control"],/no-store/);
 await page.getByRole("button",{name:"Close player"}).click();await page.getByRole("button",{name:"Save show",exact:true}).click();await page.getByRole("button",{name:"Remove saved show"}).waitFor();await listenerCtx.close();
 assert.equal((await json(listener,api)).shows[0].saved,true);assert.equal((await json(mod,api)).shows[0].saved,false);
 const full=await call(listener,audio(episode));assert.equal(full.status,200);assert.equal(full.headers.get("content-type"),"audio/mpeg");assert.equal(full.headers.get("accept-ranges"),"bytes");assert.match(full.headers.get("cache-control"),/no-store/);const bytes=Buffer.from(await full.arrayBuffer());assert.equal(Number(full.headers.get("content-length")),bytes.length);assert.ok(bytes.length>100);assert.ok(!bytes.includes(Buffer.from("SYNTHETIC_PRIVATE")));
 const range=await call(listener,audio(episode),"GET",undefined,{range:"bytes=0-3"});assert.equal(range.status,206);assert.equal(range.headers.get("content-range"),`bytes 0-3/${bytes.length}`);assert.deepEqual(Buffer.from(await range.arrayBuffer()),bytes.subarray(0,4));
 const suffix=await call(listener,audio(episode),"GET",undefined,{range:"bytes=-2"});assert.equal(suffix.status,206);assert.deepEqual(Buffer.from(await suffix.arrayBuffer()),bytes.subarray(-2));
 assert.equal((await call(listener,audio(episode),"GET",undefined,{range:"bytes=0-1,2-3"})).status,416);
 assert.equal((await call(listener,audio(episode),"HEAD")).status,200);assert.equal((await call(null,audio(episode))).status,401);assert.equal((await call(young,audio(episode))).status,403);
 assert.equal((await call(listener,audio(episode),"GET",undefined,{"sec-fetch-site":"cross-site"})).status,403);
 // Locate exact stored raw media UUID only in the isolated DB. It cannot be retrieved or attached as ordinary media.
 await stop();db=new PGlite(join(dir,"db"));let mediaId;try{mediaId=(await db.query("select media_id from podcast_episodes where id=$1",[episode])).rows[0].media_id;}finally{await db.close();}await start();
 assert.equal((await call(owner,"/api/media/"+mediaId)).status,404);assert.equal((await call(listener,"/api/media/"+mediaId)).status,404);assert.ok((await call(owner,"/api/posts","POST",{body:"Synthetic attempt",mediaId})).status>=400);
 await json(blocked,"/api/users/"+owner.handle+"/relate","POST",{action:"block"});assert.equal((await json(blocked,api)).shows.length,0);assert.equal((await call(blocked,audio(episode))).status,404);
 await json(muted,"/api/users/"+owner.handle+"/relate","POST",{action:"mute"});assert.equal((await call(muted,audio(episode))).status,404);
 await json(listener,"/api/keywords","POST",{phrase:"Synthetic Podcast"});assert.equal((await json(listener,api)).shows.length,0);assert.equal((await call(listener,audio(episode))).status,404);const keyword=(await json(listener,"/api/keywords")).keywords.find(k=>k.phrase==="synthetic podcast");assert.ok(keyword);await json(listener,"/api/keywords?id="+keyword.id,"DELETE");
 await json(owner,"/api/me","PATCH",{visibility:"approved"});assert.equal((await json(listener,api)).shows.length,0);assert.equal((await call(listener,audio(episode))).status,404);
 await json(owner,"/api/me","PATCH",{visibility:"public"});assert.equal((await json(listener,api)).shows.length,0,"Not automatically relisted");await json(owner,api,"POST",{action:"list_show",id:show,listed:true});
 await setBudget(1024*1024*1024-3);const races=await Promise.all(Array.from({length:4},()=>call(listener,audio(episode),"GET",undefined,{range:"bytes=0-0"})));assert.equal(races.filter(r=>r.status===206).length,3);assert.equal(races.filter(r=>r.status===429).length,1);assert.equal((await call(listener,audio(episode),"HEAD")).status,200);
 await setBudget(0,100*1024*1024-1);const per=await Promise.all([call(listener,audio(episode),"GET",undefined,{range:"bytes=0-0"}),call(listener,audio(episode),"GET",undefined,{range:"bytes=0-0"})]);assert.equal(per.filter(r=>r.status===206).length,1);assert.equal(per.filter(r=>r.status===429).length,1);await setBudget(0);
 await json(listener,"/api/reports","POST",{targetType:"podcast_episode",episodeId:episode,category:"spam"},201);
 const normal=(await json(mod,"/api/moderation?category=spam")).reports[0];assert.equal(normal.podcast_episode_id,episode);assert.equal((await call(listener,audio(episode,"report",normal.id))).status,404);assert.equal((await call(mod,audio(episode,"report",normal.id))).status,200);
 await json(owner,"/api/moderation/"+normal.id,"POST",{action:"hide"},403);await json(mod,"/api/moderation/"+normal.id,"POST",{action:"hide"});assert.equal((await call(listener,audio(episode))).status,404);assert.equal((await call(owner,audio(episode,"own"))).status,404);
 await stop();env.GIVER_PODCASTS_ENABLED="0";await start();assert.equal((await json(owner,api+"?mine=1")).enabled,false);assert.equal((await call(owner,audio(episode,"own"))).status,404);
 await json(owner,api,"POST",{action:"remove_episode",id:episode,confirmed:true});assert.equal((await json(owner,api+"?mine=1")).episodes.length,0);
 await stop();env.GIVER_PODCASTS_ENABLED="1";await start();
 // Second draft: verify exact rights header, invalid file fail-closed, no media created until real silent processing.
 await json(owner,api,"POST",{action:"prepare_episode",showId:show,title:"Missing rights",description:"",rightsConfirmed:false},400);
 const second=(await json(owner,api,"POST",{action:"prepare_episode",showId:show,title:"Second silent episode",description:"Fixture",rightsConfirmed:true},201)).id;
 await upload(owner,second,silent,400,false);await upload(owner,second,Buffer.from("invalid"),400);assert.equal((await json(owner,api+"?mine=1")).episodes[0].status,"draft");
 await upload(owner,second,silent);await json(mod,review,"POST",{id:second,action:"approve",confirmed:true});
 await json(reporter,"/api/reports","POST",{targetType:"podcast_episode",episodeId:second,category:"child_safety",details:"MUST_NOT_COPY"},201);
 for(const who of [owner,backup,mod,listener,reporter])for(const mode of ["ordinary","own","review"])assert.equal((await call(who,audio(second,mode))).status,404);
 assert.equal((await json(mod,"/api/moderation?category=child_safety")).reports.length,0);const cases=(await json(backup,"/api/moderation?category=child_safety")).reports;assert.equal(cases.length,1);assert.equal(cases[0].child_safety_case.targetType,"podcast_episode");assert.ok(!JSON.stringify(cases).includes("MUST_NOT_COPY"));
 const child=cases[0].id;await json(reporter,"/api/account","DELETE",{password:pw,confirmed:true});const hold=(await json(backup,"/api/admin/child-safety-holds?report="+child));assert.equal(hold.available,true);assert.equal(hold.attachments.length,1);assert.equal(hold.attachments[0].mime,"audio/mpeg");
 const future=new Date(Date.now()+86400000*3).toISOString().slice(0,10),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10),basis={confirmed:true,authority:"Synthetic fixture authority",rationale:"Synthetic selected recording",lawfulUntil:future,reviewOn:tomorrow};
 const held=await json(backup,"/api/admin/child-safety-holds","POST",{action:"create",mediaIds:[hold.attachments[0].id],reportId:child,...basis},201);
 await json(owner,"/api/account","DELETE",{password:pw,confirmed:true});assert.equal((await json(listener,api)).shows.length,0);
 await stop();db=new PGlite(join(dir,"db"));try{const row=(await db.query("select owner_id,safety_quarantined,podcast_audio from media where id=$1",[hold.attachments[0].id])).rows[0];assert.equal(row.owner_id,null);assert.equal(row.safety_quarantined,true);assert.equal(row.podcast_audio,true);assert.equal((await db.query("select count(*)::int as n from podcast_episodes")).rows[0].n,0);}finally{await db.close();}await start();
 await json(backup,"/api/admin/child-safety-holds","POST",{action:"dispose",caseId:held.caseId,confirmed:true,authority:"Synthetic fixture authority",rationale:"Authorized synthetic disposition",earlyReleaseBasis:"Synthetic early release"});
 await stop();db=new PGlite(join(dir,"db"));try{assert.equal((await db.query("select count(*)::int as n from media where podcast_audio")).rows[0].n,0);assert.equal((await db.query("select count(*)::int as n from podcast_shows")).rows[0].n,0);}finally{await db.close();}
 console.log("Actual mobile creator upload/review/listen/save, rights and silent reencode, private/no-store range serving, generic-media denial, block/mute/privacy withdrawal, atomic global/member byte budgets, ordinary report hide/delete, child referral anonymity, metadata-only hold and creator account deletion/disposition verified on disposable DB.");
}finally{if(browser)await browser.close();await stop();await rm(dir,{recursive:true,force:true});}
