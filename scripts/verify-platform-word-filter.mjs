// Isolated synthetic test of real built Next routes. No production credentials, network or member data.
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {mkdtemp,readdir,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {createRequire} from "node:module";
const dir=await mkdtemp(join(tmpdir(),"giver-word-policy-fixture-"));
const migration="132_platform_blocked_words.sql";
const ids={},tokens={},users=["wordowner","wordmod","wordauthor","wordreader","wordprivate","wordcabin","wordquote","wordedit","wordjukebox","wordrepair"];
const db=new PGlite(join(dir,"db"));
let old,oldPrivate,repairSafe,repairBlocked,requestChecks=0,checks=0,browser,app,log="";
const mark=()=>checks++;
const blocked="This post contains a word or phrase that is not allowed on Giv’er. Edit your text and try again.";
try{
 await db.exec("create table schema_migrations(name text primary key)");
 for(const file of (await readdir("migrations")).filter(n=>n.endsWith(".sql")&&n!==migration).sort()){
  await db.exec(await readFile(join("migrations",file),"utf8"));await db.query("insert into schema_migrations values($1)",[file]);
 }
 for(const h of users){
  ids[h]=randomUUID();tokens[h]=randomBytes(32).toString("base64url");
  await db.query("insert into users(id,handle,display_name,email,password_hash,role,visibility,dm_policy,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-only',$4,$5,'everyone',now()-interval '2 days','adult',now())",[ids[h],h,h+"@fixture.invalid",h==="wordmod"?"moderator":"user",h==="wordprivate"?"approved":"public"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[ids[h],createHash("sha256").update(tokens[h]).digest("hex")]);
 }
 await db.query("insert into cabin_members(cabin_id,user_id) values('hockey',$1),('music',$2)",[ids.wordcabin,ids.wordjukebox]);
 async function fixture(actor,body){return (await db.query("insert into posts(author_id,body) values($1,$2) returning id",[ids[actor],body])).rows[0].id;}
 old=await fixture("wordauthor","Synthetic legacy retard quotation");
 oldPrivate=await fixture("wordprivate","Synthetic legacy follower-only content");
 repairSafe=await fixture("wordrepair","Legacy repair https://www.facebook.com/share/r/SyntheticRepairSafe123/");
 repairBlocked=await fixture("wordrepair","Legacy retard repair https://www.facebook.com/share/r/SyntheticRepairBlocked123/");
 const before=(await db.query("select id,body,hidden,removed from posts order by id")).rows;
 await db.exec(await readFile(join("migrations",migration),"utf8"));await db.query("insert into schema_migrations values($1)",[migration]);
 await db.exec(await readFile(join("migrations",migration),"utf8"));
 assert.deepEqual((await db.query("select id,body,hidden,removed from posts order by id")).rows,before);
 assert.deepEqual((await db.query("select phrase from platform_blocked_words")).rows,[{phrase:"retard"}]);
 assert.deepEqual((await db.query("select action,phrase,actor_id from platform_word_filter_audit")).rows,[{action:"seed",phrase:"retard",actor_id:null}]);mark();
}finally{await db.close();}
// Fixture-only provider response for the exact two synthetic repair links.
// All other external HTTP requests are rejected; no real provider traffic.
const preload=join(dir,"mock-fetch.mjs");
await writeFile(preload,`const original=globalThis.fetch;
const canonical="https://www.facebook.com/reel/123456789012345/";
globalThis.fetch=async(input,init={})=>{
 const u=new URL(typeof input==="string"||input instanceof URL?input:input.url);
 if(u.hostname==="127.0.0.1"||u.hostname==="localhost")return original(input,init);
 if(u.origin==="https://www.facebook.com"&&["/share/r/SyntheticRepairSafe123/","/share/r/SyntheticRepairBlocked123/"].includes(u.pathname)&&init.method==="HEAD")return new Response(null,{status:302,headers:{location:canonical}});
 if(u.origin==="https://graph.facebook.com"&&u.pathname==="/v27.0/oembed_video"&&u.searchParams.get("url")===canonical&&init.method==="GET")return new Response(JSON.stringify({provider_name:"Facebook",html:'<iframe src="https://www.facebook.com/plugins/video.php?href='+encodeURIComponent(canonical)+'"></iframe>'}),{status:200,headers:{"content-type":"application/json"}});
 throw Error("External network refused by synthetic fixture");
};`);
const listener=createServer();await new Promise(done=>listener.listen(0,"127.0.0.1",done));const port=listener.address().port;await new Promise(done=>listener.close(done));
const base="http://127.0.0.1:"+port;
const env={PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:dir,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:"wordowner",GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_PODCASTS_ENABLED:"0",NODE_OPTIONS:"--import="+preload};
const csrf=randomBytes(32).toString("base64url");
async function start(){
 log="";app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
 app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
 for(let i=0;i<150;i++){try{if((await fetch(base+"/api/health")).ok)return;}catch{}await new Promise(r=>setTimeout(r,200));}
 throw Error("Synthetic app did not start");
}
async function stop(){if(!app)return;const p=app;app=null;if(p.exitCode===null){p.kill("SIGTERM");await new Promise(done=>{p.once("exit",done);setTimeout(done,3000).unref();});}}
async function req(actor,path,method="GET",data,expected=200,opts={}){
 const headers={origin:opts.origin??base,"sec-fetch-site":"same-origin"};
 if(actor)headers.cookie="nl_session="+tokens[actor]+"; nl_csrf="+csrf;
 if(opts.csrf!==false&&method!=="GET")headers["x-csrf-token"]=csrf;
 if(data!==undefined)headers["content-type"]="application/json";
 const r=await fetch(base+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data)});
 let result;try{result=await r.json();}catch{result={};}
 if(expected!==null)assert.equal(r.status,expected,method+" "+path+": "+JSON.stringify(result));
 assert.match(r.headers.get("cache-control")??"",/no-store/);requestChecks++;
 return {body:result,status:r.status,headers:r.headers};
}
const postPath=id=>"/api/posts/"+id,adminPath="/api/admin/blocked-words",owner="wordowner";
async function post(actor,body,extra={},expected=201,path="/api/posts"){
 const x=await req(actor,path,"POST",{body,...extra},expected);
 if(expected===422){assert.equal(x.body.error,blocked);assert.doesNotMatch(JSON.stringify(x.body),/retard|bad phrase|strasse|foo\.\*bar|REJECTED_MARKER/i);}
 return x.body.post;
}
async function edit(actor,id,body,expected=200,method="PATCH"){
 const x=await req(actor,postPath(id),method,{body},expected);
 if(expected===422){assert.equal(x.body.error,blocked);assert.doesNotMatch(JSON.stringify(x.body),/retard|REJECTED_MARKER/i);}
 return x.body.post;
}
async function change(action,phrase,expected=200){return (await req(owner,adminPath,"POST",{action,phrase},expected)).body;}
try{
 await start();
 await req(null,adminPath,"GET",undefined,401);
 await req("wordauthor",adminPath,"GET",undefined,403);
 await req("wordmod",adminPath,"GET",undefined,403);
 await req("wordmod",adminPath,"POST",{action:"add",phrase:"moderator fixture"},403);
 await req(owner,adminPath,"POST",{action:"add",phrase:"csrf fixture"},403,{csrf:false});
 await req(owner,adminPath,"POST",{action:"add",phrase:"origin fixture"},403,{origin:"https://outside.example.invalid"});
 assert.deepEqual((await req(owner,adminPath)).body,{phrases:["retard"],limit:100});mark();
 for(const h of [null,"wordauthor","wordmod"]){
  const page=await fetch(base+"/admin/blocked-words",{redirect:"manual",headers:h?{cookie:"nl_session="+tokens[h]+"; nl_csrf="+csrf}:{}});
  assert.ok([401,403,307].includes(page.status),h+": "+page.status);
  assert.doesNotMatch(await page.text(),/Word or phrase to block|Current blocked words and phrases/);
 }
 const page=await fetch(base+"/admin/blocked-words",{headers:{cookie:"nl_session="+tokens[owner]+"; nl_csrf="+csrf}});
 assert.equal(page.status,200);assert.match(page.headers.get("x-robots-tag")??"",/noindex/);
 const pageText=await page.text();assert.match(pageText,/Blocked words and phrases/);assert.match(pageText,/Direct messages and profile fields are not checked/);assert.match(pageText,/no automatic bans/);
 const admin=await fetch(base+"/admin",{headers:{cookie:"nl_session="+tokens[owner]+"; nl_csrf="+csrf}});assert.equal(admin.status,200);assert.match(await admin.text(),/\/admin\/blocked-words/);mark();

 for(const text of ["retard","RETARD!","“retard”","re\u200Btard","re\u2060tard","ｒｅｔａｒｄ","(#retard)","REJECTED_MARKER retard"]){await post("wordauthor",text,{},422);}
 for(const text of ["retardant is safe","retards are a distinct word","pre_retard","retard2","xretard","retardé"]){const p=await post("wordauthor",text);assert.equal(p.body,text);}
 const safety=await req("wordreader","/api/posts","POST",{body:"I will kill you."},422);assert.match(safety.body.error,/safety rules/);mark();
 const original=await post("wordreader","A harmless parent");
 await post("wordreader","Retard",{replyToId:original.id},422);const reply=await post("wordreader","A safe reply",{replyToId:original.id});assert.equal(reply.replyToId,original.id);
 await post("wordcabin","retard",{},422,"/api/cabins/hockey/posts");const cabin=await post("wordcabin","A safe Cabin topic",{},201,"/api/cabins/hockey/posts");assert.equal(cabin.cabinId,"hockey");
 await post("wordcabin","retard",{replyToId:cabin.id},422);
 await post("wordquote","retard",{quoteOfId:original.id},422);const legacyQuote=await post("wordquote","Safe new commentary",{quoteOfId:old});assert.ok(legacyQuote.quoteOfId===old||legacyQuote.quote?.id===old);
 await edit("wordreader",reply.id,"retard",422);await edit("wordcabin",cabin.id,"retard",422,"POST");await edit("wordquote",legacyQuote.id,"retard",422);
 assert.equal((await req("wordreader",postPath(reply.id))).body.post.body,"A safe reply");assert.equal((await req("wordcabin",postPath(cabin.id))).body.post.body,"A safe Cabin topic");assert.equal((await req("wordquote",postPath(legacyQuote.id))).body.post.body,"Safe new commentary");mark();
 const editable=await post("wordedit","Unchanged original");
 await edit("wordedit",editable.id,"REJECTED_MARKER retard",422);assert.equal((await req("wordedit",postPath(editable.id))).body.post.body,"Unchanged original");
 await edit("wordedit",editable.id,"retard",422,"POST");assert.equal((await req("wordedit",postPath(editable.id))).body.post.body,"Unchanged original");
 assert.equal((await edit("wordedit",editable.id,"retardant is fine")).body,"retardant is fine");await edit("wordreader",editable.id,"retard",404);mark();
 await post("wordprivate","REJECTED_MARKER retard",{},422);
 const priv=await post("wordprivate","retardant is harmless");
 await req("wordreader",postPath(priv.id),"GET",undefined,404);
 await req("wordprivate","/api/me","PATCH",{visibility:"public",bio:"retard"},200);
 assert.equal((await req("wordreader",postPath(priv.id))).body.post.body,"retardant is harmless");
 assert.equal((await req("wordreader",postPath(oldPrivate))).body.post.body,"Synthetic legacy follower-only content");mark();
 const dm=(await req("wordauthor","/api/messages/wordreader","POST",{body:"retard"},201)).body.message;assert.equal(dm.body,"retard");
 assert.ok((await req("wordreader","/api/messages/wordauthor")).body.messages.some(m=>m.body==="retard"));mark();
 const jukebox={title:"Synthetic title",artist:"Synthetic artist",link:"https://youtu.be/abcdefghijk",comment:"retard"};
 const j=(await req("wordjukebox","/api/jukebox","POST",jukebox,422)).body;assert.equal(j.error,blocked);
 const okJ=await req("wordjukebox","/api/jukebox","POST",{...jukebox,comment:"safe synthetic comment"},201);assert.ok(okJ.body.post);mark();
 for(const [id,expected] of [[repairSafe,200],[repairBlocked,422]]){
  const path=postPath(id)+"/repair-link";
  const prep=(await req("wordrepair",path,"POST",{action:"preview",consent:true},200)).body;assert.match(prep.ticket,/^[A-Za-z0-9_-]{43}$/);
  const fixed=(await req("wordrepair",path,"POST",{action:"confirm",ticket:prep.ticket},expected)).body;
  if(expected===422)assert.equal(fixed.error,blocked);else assert.match(fixed.post.body,/facebook\.com\/reel\/123456789012345/);
 }
 mark();

 assert.ok((await change("add","Bad Phrase")).phrases.includes("bad phrase"));
 await change("add","ＢＡＤ\u200b   PHRASE",409);await change("add","***",400);await change("add","x".repeat(81),400);
 await post("wordcabin","A BAD\n\tPHRASE here",{},422);await post("wordcabin","bad phrases are distinct",{},201);
 await change("add","foo.*bar");await post("wordcabin","fooXXbar",{},201);await post("wordcabin","foo.*bar",{},422);
 await change("add","Straße");await post("wordquote","STRASSE",{},422);await post("wordquote","Forstrasse",{},201);
 await change("remove","bad phrase");await post("wordcabin","bad phrase",{},201);
 await change("remove","no such rule",404);await change("remove","foo.*bar");await change("remove","STRASSE");
 await change("remove","retard");await post("wordedit","retard",{},201);
 await change("add","retard");await post("wordedit","retard",{},422);mark();

 if(process.env.PLAYWRIGHT_DRIVER_PATH&&process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE){
  const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
  browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await context.addCookies([{name:"nl_session",value:tokens[owner],url:base},{name:"nl_csrf",value:csrf,url:base}]);
  const p=await context.newPage();await context.route("**/*",route=>route.request().url().startsWith(base+"/")?route.continue():route.abort());
  await p.goto(base+"/admin/blocked-words");await p.getByLabel("Word or phrase to block").fill("ui fixture phrase");
  await p.getByRole("button",{name:"Add to blocked list"}).click();await p.getByText("Word or phrase added.").waitFor();
  await p.getByRole("button",{name:"Remove ui fixture phrase from blocked list"}).click();await p.getByText("Word or phrase removed.").waitFor();
  await context.close();await browser.close();browser=undefined;mark();
 }else console.log("Physical Chromium admin hydration unavailable; real SSR owner page and API checked.");
 let limited=false;
 for(let i=0;i<16;i++){const result=await req(owner,adminPath,"POST",{action:"add",phrase:"***"},null);
  if(result.status===429){assert.ok(Number(result.headers.get("retry-after"))>0);limited=true;break;}
  assert.equal(result.status,400);
 }
 assert.ok(limited);mark();
 // No real member data; check exact persisted state in synthetic database after stop.
 await stop();
 const inspect=new PGlite(join(dir,"db"));
 try{
  assert.equal((await inspect.query("select count(*)::int as n from posts where body like '%REJECTED_MARKER%'")).rows[0].n,0);
  assert.equal((await inspect.query("select count(*)::int as n from post_edit_history where body like '%REJECTED_MARKER%'")).rows[0].n,0);
  assert.equal((await inspect.query("select count(*)::int as n from users where suspended")).rows[0].n,0);
  assert.equal((await inspect.query("select body from posts where id=$1",[repairBlocked])).rows[0].body,"Legacy retard repair https://www.facebook.com/share/r/SyntheticRepairBlocked123/");
  const audit=(await inspect.query("select action,phrase,actor_id from platform_word_filter_audit order by created_at,id")).rows;
  assert.equal(audit.filter(r=>r.action==="seed").length,1);
  assert.ok(audit.filter(r=>r.action!=="seed").every(r=>r.actor_id===ids.wordowner));
  assert.ok(!audit.some(r=>r.phrase.includes("REJECTED_MARKER")||r.phrase.includes("csrf fixture")||r.phrase.includes("moderator fixture")));
  assert.deepEqual((await inspect.query("select phrase from platform_blocked_words")).rows,[{phrase:"retard"}]);mark();
  // Re-applying migration after owner removal must not silently re-add the seed.
  await inspect.query("delete from platform_blocked_words where phrase='retard'");
  await inspect.exec(await readFile(join("migrations",migration),"utf8"));
  assert.deepEqual((await inspect.query("select phrase from platform_blocked_words")).rows,[]);mark();
  for(let i=0;i<100;i++)await inspect.query("insert into platform_blocked_words(phrase) values($1)",["fixture limit "+i]);
  await inspect.exec("delete from rate_events; delete from rate_limit_locks");
 }finally{await inspect.close();}
 await start();
 assert.equal((await req(owner,adminPath)).body.phrases.length,100);await change("add","one too many",409);mark();
 await change("remove","fixture limit 0");await change("remove","fixture limit 1");
 const duplicateResults=await Promise.all([req(owner,adminPath,"POST",{action:"add",phrase:"concurrent fixture"},null),req(owner,adminPath,"POST",{action:"add",phrase:"CONCURRENT FIXTURE"},null)]);
 assert.deepEqual(duplicateResults.map(r=>r.status).sort(),[200,409]);
 const postAfter=await req("wordreader","/api/posts","POST",{body:"concurrent fixture"},422);assert.equal(postAfter.body.error,blocked);mark();
 await stop();
 const unavailable=new PGlite(join(dir,"db"));
 try{await unavailable.exec("delete from platform_word_filter_gate; delete from rate_events; delete from rate_limit_locks");}finally{await unavailable.close();}
 await start();
 await req(owner,adminPath,"GET",undefined,503);
 await req(owner,adminPath,"POST",{action:"add",phrase:"test unavailable"},503);
 await req("wordreader","/api/posts","POST",{body:"Unrelated safe text"},503);
 await req("wordedit",postPath(editable.id),"PATCH",{body:"Unrelated safe edit"},503);
 await req("wordreader","/api/messages/wordauthor","POST",{body:"Safe DM during word policy outage"},201);mark();
 console.log("PASS real API word-filter fixture: "+checks+" grouped checks, "+requestChecks+" verified no-store HTTP API responses; no actual data or external network.");
}catch(e){console.error(log.slice(-4000));throw e;}finally{if(browser)await browser.close();await stop();await rm(dir,{recursive:true,force:true});}
