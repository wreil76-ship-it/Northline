// Synthetic providers and local accounts only. Never call real news services during CI.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";

const dir=await mkdtemp(join(tmpdir(),"giver-news-fixtures-"));
const db=new PGlite(join(dir,"db"));
const tokens={};
try {
  await db.exec("create table schema_migrations (name text primary key)");
  for(const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()) {
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[name]);
  }
  for(const handle of ["reader","mutedreader","ineligible"]) {
    const id=randomUUID(); tokens[handle]=randomBytes(32).toString("base64url");
    await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-only','public',now()-interval '48 hours',$4,now()-interval '1 day')",[id,handle,handle+"@fixture.invalid",handle==="ineligible"?"ineligible":"adult"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(tokens[handle]).digest("hex")]);
    if(handle==="mutedreader")await db.query("insert into muted_keywords(user_id,phrase) values($1,'festival')",[id]);
  }
}finally{await db.close()}

const logPath=join(dir,"requests.log");
const mock=join(dir,"news-mock.mjs"),controlPath=join(dir,"news-control.json");
await writeFile(controlPath,JSON.stringify({offsetMs:0,mode:"slow"}));
await writeFile(mock,[
  'import {appendFileSync,readFileSync} from "node:fs";',
  'const initial=globalThis.fetch;',
  'const control=()=>JSON.parse(readFileSync('+JSON.stringify(controlPath)+',"utf8"));',
  'if(process.env.NEWS_RESPONSIVE_FIXTURE==="1"){const originalNow=Date.now;Date.now=()=>originalNow()+control().offsetMs;}',
  'const slow=(ms,signal)=>new Promise((resolve,reject)=>{if(signal?.aborted){reject(signal.reason);return;}const timer=setTimeout(resolve,ms);signal?.addEventListener("abort",()=>{clearTimeout(timer);reject(signal.reason)},{once:true});});',
  'const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");',
  'const date=new Date().toISOString();',
  'const make=(n,publisher,title,original_url,published_at=date)=>({uuid:id(n),publisher,title,original_url,published_at,description:"DO_NOT_EXPOSE",body:"DO_NOT_EXPOSE",image:"https://fixture.invalid/tracker"});',
  'const ca=[make(1,"CBC News","Fixture maple festival raises community funds","https://www.cbc.ca/news/fixture-story?utm_source=tracker#fragment"),',
  'make(2,"Global News","Fixture maple festival raises community funds","https://globalnews.ca/news/fixture-article"),',
  'make(3,"CBC News","Fixture maple festival raises community funds","https://www.cbc.ca/news/fixture-other"),',
  'make(4,"CTV News","Fixture hockey team celebrates championship","https://www.ctvnews.ca/news/fixture-hockey"),',
  'make(5,"CBC News","Bad URL fixture","https://cbc.ca.evil.invalid/news/fixture"),',
  'make(6,"Unknown Source","Insecure link fixture","http://cbc.ca/news/insecure"),',
  'make(7,"CBC News","Stale story fixture","https://www.cbc.ca/news/fixture-old","2000-01-01T00:00:00.000Z"),',
  'make(8,"CBC News","Redirect story fixture","https://www.cbc.ca/redirect/to-external"),',
  'make(9,"CBC News","<script>untrusted</script>","https://www.cbc.ca/news/fixture-markup")];',
  'const world=[make(10,"Reuters","World fixture election result","https://www.reuters.com/world/fixture-story")];',
  'const broad=[make(11,"Associated Press","World fixture international council meets","https://apnews.com/article/fixture-council"),make(12,"Unknown Outlet","Untrusted broad fixture","https://unknown.invalid/fixture")];',
  'globalThis.fetch=async function(input,options){',
  ' const url=new URL(typeof input==="string"||input instanceof URL?input:input.url);',
  ' if(url.hostname!=="api.freenewsapi.io")return initial(input,options);',
  ' if(url.protocol!=="https:"||!["/v1/news","/v1/details"].includes(url.pathname))throw new Error("unsafe destination");',
  ' const headers=new Headers(options?.headers);',
  ' if(headers.has("cookie")||headers.has("authorization")||headers.get("x-api-key")!=="fixture-only-news-key"||options?.credentials!=="omit")throw new Error("private context or invalid auth leaked");',
  ' if(options?.redirect!=="error"||url.searchParams.has("apiKey"))throw new Error("unsafe request");',
  ' if(url.pathname==="/v1/news"){',
  ' const isWorld=url.searchParams.get("topic")==="world",isBroad=!isWorld&&!url.searchParams.has("country"); const offset=Number(url.searchParams.get("offset"));',
  ' if(url.searchParams.get("language")!=="en"||url.searchParams.get("order_by")!=="recent"||(!isWorld&&!isBroad&&url.searchParams.get("country")!=="CA")||![0,10,20,30].includes(offset))throw new Error("unsafe query");',
  ' appendFileSync('+JSON.stringify(logPath)+',isWorld?"world\\n":isBroad?"broad\\n":"canada\\n");',
  ' if(process.env.NEWS_RESPONSIVE_FIXTURE==="1"&&!isWorld&&!isBroad&&offset===0){if(control().mode==="fail")return Response.json({error:"fixture private response marker"},{status:503});if(control().mode==="slow")await slow(5200,options?.signal);}',
  ' if(process.env.NEWS_RATE_LIMIT_FIXTURE==="1")return Response.json({status:"error"},{status:429,headers:{"Retry-After":"3600"}});',
  ' if(process.env.NEWS_PARTIAL_FIXTURE==="1"&&!isWorld&&offset===10)return Response.json({error:"fixture private response marker"},{status:503});',
  ' const data=offset===0?(isWorld?world:isBroad?broad:ca):[];return Response.json({data:data.map(({uuid,publisher,title,published_at})=>({uuid,publisher,title,published_at})),meta:{returned:data.length}});',
  ' }',
  ' const selected=[...ca,...world,...broad].find(row=>row.uuid===url.searchParams.get("uuid"));',
  ' if(!selected)throw new Error("unexpected detail lookup");',
  ' appendFileSync('+JSON.stringify(logPath)+',"detail-"+Number(selected.uuid.slice(-2))+"\\n");',
  ' if(process.env.NEWS_PARTIAL_FIXTURE==="1"&&selected.uuid===id(1))return Response.json({error:"fixture private response marker"},{status:503});',
  ' return Response.json({data:selected});',
  '};'
].join("\n"));
const socket=createServer();await new Promise(done=>socket.listen(0,"127.0.0.1",done));const port=socket.address().port;await new Promise(done=>socket.close(done));
const origin="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",GIVER_TRENDING_NEWS_ENABLED:"1",FREE_NEWS_API_KEY:"fixture-only-news-key"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,["--import",mock,resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="",browser;app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const pause=ms=>new Promise(done=>setTimeout(done,ms));
async function req(who,path,status=200){
  const response=await fetch(origin+path,{headers:who?{cookie:"nl_session="+tokens[who]}:{}});
  assert.equal(response.status,status,path);
  assert.match(response.headers.get("cache-control"),/private, no-store/);
  return response.json();
}
try{
  let healthy=false;
  for(let n=0;n<150;n++){try{healthy=(await fetch(origin+"/api/health")).ok;if(healthy)break}catch{}await pause(200)}
  assert.ok(healthy);
  await req(null,"/api/news?region=canada",401);
  await req("ineligible","/api/news?region=canada",403);
  await req("reader","/api/news?region=invalid",400);
  await req("reader","/api/news?region=canada&region=world",400);
  if(process.env.NEWS_RESPONSIVE_FIXTURE==="1") {
    const short="/api/news?region=canada&wait=short";
    let context,page;
    if(process.env.PLAYWRIGHT_DRIVER_PATH){
      const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
      browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
      context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
      await context.addCookies([{name:"nl_session",value:tokens.reader,url:origin}]);
      await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      page=await context.newPage();await page.goto(origin+"/news");
      await page.getByText("Checking headlines. This can take a moment…",{exact:true}).waitFor();
      assert.ok(await page.getByRole("button",{name:"Refresh"}).isDisabled());
    }
    const started=performance.now();
    const [first,other]=await Promise.all([req("reader",short),req("mutedreader",short)]);
    const elapsedMs=Math.round(performance.now()-started);
    console.log("NEWS_COLD_WAIT_MS "+elapsedMs);
    assert.ok(elapsedMs<6000,"bounded cold HTTP wait");
    for(const item of [first,other]){assert.equal(item.refreshing,true);assert.equal(item.updatedAt,null);assert.equal(item.unavailable,false);}
    assert.deepEqual((await readFile(logPath,"utf8")).trim().split("\n"),["canada"],"concurrent readers share slow cold fetch");
    // Old clients still receive the completed legacy response, not progress.
    const cold=await req("reader","/api/news?region=canada");
    assert.equal(cold.refreshing,undefined);assert.equal(cold.unavailable,false);assert.equal(cold.stories.length,2);
    const oldAt=cold.updatedAt;
    assert.equal((await req("mutedreader",short)).stories.length,1);
    const freshCalls=(await readFile(logPath,"utf8")).trim().split("\n");
    assert.deepEqual(freshCalls,["canada","canada","detail-1","detail-2","detail-4","detail-3","detail-5","detail-8"]);
    if(page){
      await page.getByText("Similar coverage from 2 outlets").waitFor({timeout:45000});
      assert.ok(await page.getByRole("button",{name:"Refresh"}).isEnabled());
    }
    await writeFile(controlPath,JSON.stringify({offsetMs:16*60_000,mode:"fail"}));
    const stale=await req("reader",short);
    assert.equal(stale.stale,true);assert.equal(stale.updatedAt,oldAt);assert.equal(stale.stories.length,2);
    const settled=await req("reader","/api/news?region=canada");
    assert.equal(settled.stale,true);assert.equal(settled.updatedAt,oldAt);
    assert.equal((await req("mutedreader",short)).stories.length,1);
    for(let i=0;i<4;i++)assert.equal((await req("reader",short)).stale,true);
    assert.deepEqual((await readFile(logPath,"utf8")).trim().split("\n"),[...freshCalls,"canada"],"failure retry cooldown");
    if(page){
      await page.getByRole("button",{name:"Refresh"}).click();
      await page.getByText(/Showing the last available update/).waitFor();
      await page.getByRole("button",{name:"🌎 World"}).click();
      assert.equal(await page.getByRole("link",{name:"Fixture maple festival raises community funds"}).count(),0);
      await page.getByRole("link",{name:"World fixture election result"}).waitFor({timeout:45000});
      await page.getByRole("button",{name:"🇨🇦 Canada"}).click();
      await page.getByText(/Showing the last available update/).waitFor();
      assert.equal(await page.getByRole("link",{name:"World fixture election result"}).count(),0);
    }else{
      const world=await req("reader","/api/news?region=world");
      assert.ok(world.stories.flatMap(s=>s.articles).some(a=>a.source==="Reuters"));
      assert.ok(world.stories.flatMap(s=>s.articles).every(a=>a.source!=="CBC News"));
    }
    await writeFile(controlPath,JSON.stringify({offsetMs:25*60*60_000,mode:"fail"}));
    const expired=await req("reader","/api/news?region=canada");
    assert.equal(expired.unavailable,true);assert.equal(expired.updatedAt,null);assert.deepEqual(expired.stories,[]);
    const postExpiryCount=(await readFile(logPath,"utf8")).trim().split("\n").length;
    for(let i=0;i<4;i++)assert.equal((await req("reader",short)).unavailable,true);
    assert.equal((await readFile(logPath,"utf8")).trim().split("\n").length,postExpiryCount);
    assert.equal(log.includes("fixture-only-news-key"),false);assert.equal(log.includes("fixture private response marker"),false);
    if(page){
      // A same-origin API that never settles its progress response cannot
      // trap the actual mobile page in an endless automatic loading loop.
      // No upstream request is made for this deliberately synthetic phase.
      let progressRequests=0;
      await page.route("**/api/news?**",async route=>{
        progressRequests++;
        await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({stories:[],updatedAt:null,stale:false,unavailable:false,refreshing:true})});
      });
      await page.clock.install();
      const nextProgress=()=>page.waitForResponse(response=>response.url().includes("/api/news?")&&response.status()===200);
      let progress=nextProgress();await page.getByRole("button",{name:"Refresh"}).click();await progress;await page.waitForTimeout(80);
      for(let n=0;n<8;n++){
        progress=nextProgress();await page.clock.fastForward(5_000);await progress;await page.waitForTimeout(80);
      }
      await page.getByText("News is temporarily unavailable. Please check back or refresh.",{exact:true}).waitFor();
      assert.ok(await page.getByRole("button",{name:"Refresh"}).isEnabled());
      assert.equal(progressRequests,9);
      await page.clock.fastForward(10_000);assert.equal(progressRequests,9,"bounded automatic retry count");
      assert.equal(await page.getByText("Checking headlines. This can take a moment…",{exact:true}).count(),0);
      assert.equal((await readFile(logPath,"utf8")).trim().split("\n").length,postExpiryCount,"no additional provider calls");
    }
    if(context)await context.close();
    console.log("Responsive news passed: bounded cold wait, shared refresh, legacy contract, stale date, current mute, region isolation, failure cooldown and expiry"+(page?", actual mobile progress/retry and region toggles.":"."));
  } else if(process.env.NEWS_RATE_LIMIT_FIXTURE==="1") {
    const limited=await req("reader","/api/news?region=canada");
    assert.equal(limited.unavailable,true);
    assert.equal((await req("reader","/api/news?region=world")).unavailable,true);
    assert.equal((await req("mutedreader","/api/news?region=canada")).unavailable,true);
    assert.deepEqual((await readFile(logPath,"utf8")).trim().split("\n"),["canada"]);
    console.log("Provider 429 stops both regions and does not retry.");
  } else if(process.env.NEWS_PARTIAL_FIXTURE==="1") {
    const result=await req("reader","/api/news?region=canada");
    assert.equal(result.unavailable,false);
    assert.ok(result.stories.flatMap(s=>s.articles).some(a=>a.source==="Global News"));
    assert.equal(JSON.stringify(result).includes("DO_NOT_EXPOSE"),false);
    assert.match(log,/\[giver-news\]/);
    assert.match(log,/"status":503/);
    assert.equal(log.includes("fixture private response marker"),false);
    assert.equal(log.includes("fixture-only-news-key"),false);
    console.log("Partial provider failures retain verified original links; only safe diagnostic fields logged.");
  } else {
  const [a,b]=await Promise.all([req("reader","/api/news?region=canada"),req("mutedreader","/api/news?region=canada")]);
  assert.equal(a.unavailable,false);
  assert.equal(a.stories.length,2);
  assert.equal(a.stories[0].outletCount,2);
  assert.equal(a.stories[0].articles.length,2);
  assert.equal(a.stories[0].articles[0].url,"https://www.cbc.ca/news/fixture-story");
  assert.deepEqual(Object.keys(a.stories[0].articles[0]).sort(),["publishedAt","source","title","url"]);
  assert.equal(b.stories.length,1);
  assert.match(b.stories[0].articles[0].title,/hockey/);
  const w=await req("reader","/api/news?region=world");
  assert.ok(w.stories.flatMap(s=>s.articles).some(a=>a.source==="Reuters"));
  assert.ok(w.stories.flatMap(s=>s.articles).some(a=>a.source==="Associated Press"));
  assert.ok(w.stories.flatMap(s=>s.articles).every(a=>a.source!=="Unknown Outlet"));
  assert.deepEqual((await readFile(logPath,"utf8")).trim().split("\n"),["canada","canada","detail-1","detail-2","detail-4","detail-3","detail-5","detail-8","world","world","broad","broad","detail-10","detail-11"]);
  const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await context.addCookies([{name:"nl_session",value:tokens.reader,url:origin}]);
  await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await context.newPage();await page.clock.install();
  await page.goto(origin+"/");
  await page.getByRole("button",{name:"Trending News",exact:true}).click();
  await page.waitForURL("**/news");
  await page.getByRole("heading",{name:"Trending News"}).waitFor();
  await page.getByText("Similar coverage from 2 outlets").waitFor();
  assert.equal(await page.getByRole("link",{name:"FreeNewsApi.io"}).getAttribute("href"),"https://freenewsapi.io/");
  const link=page.getByRole("link",{name:"Fixture maple festival raises community funds",exact:true}).first();
  assert.equal(await link.getAttribute("href"),"https://www.cbc.ca/news/fixture-story");
  assert.match(await link.getAttribute("rel"),/noreferrer/);
  await page.getByRole("button",{name:"🌎 World"}).click();
  await page.getByRole("link",{name:"World fixture election result"}).waitFor();
  await page.getByRole("button",{name:"🇨🇦 Canada"}).click();
  await page.getByText("Similar coverage from 2 outlets").waitFor();
  const manual=page.waitForResponse(res=>res.url().includes("/api/news?region=canada")&&res.status()===200);
  await page.getByRole("button",{name:"Refresh"}).click();await manual;
  await page.getByText("Similar coverage from 2 outlets").waitFor();
  const auto=page.waitForResponse(res=>res.url().includes("/api/news?region=canada")&&res.status()===200);
  await page.clock.fastForward(5*60_000);await auto;
  await page.getByText("Similar coverage from 2 outlets").waitFor();
  assert.deepEqual((await readFile(logPath,"utf8")).trim().split("\n"),["canada","canada","detail-1","detail-2","detail-4","detail-3","detail-5","detail-8","world","world","broad","broad","detail-10","detail-11"]);
  await context.close();
  console.log("News tests passed: adult/session authorization, URL allowlist, muted phrases, source diversity, shared request cache, real mobile navigation and privacy.");
  }
}catch(error){console.error(log.slice(-6000));throw error}
finally{if(browser)await browser.close();app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),pause(2000)]);if(app.exitCode===null)app.kill("SIGKILL");await rm(dir,{recursive:true,force:true})}
