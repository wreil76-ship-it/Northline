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
const mock=join(dir,"news-mock.mjs");
await writeFile(mock,[
  'import {appendFileSync} from "node:fs";',
  'const initial=globalThis.fetch;',
  'globalThis.fetch=async function(input,options){',
  ' const url=new URL(typeof input==="string"||input instanceof URL?input:input.url);',
  ' if(url.hostname!=="api.currentsapi.services")return initial(input,options);',
  ' if(url.protocol!=="https:"||url.pathname!=="/v1/latest-news")throw new Error("unsafe destination");',
  ' const world=!url.searchParams.has("country");',
  ' const headers=new Headers(options?.headers);',
  ' if(headers.has("cookie")||headers.get("authorization")!=="Bearer fixture-only-news-key"||options?.credentials!=="omit")throw new Error("private user context leaked");',
  ' if(url.searchParams.get("language")!=="en"||url.searchParams.get("type")!=="1"||url.searchParams.get("page_size")!=="20"||(!world&&url.searchParams.get("country")!=="CA")||url.searchParams.has("apiKey"))throw new Error("unsafe query");',
  ' if(options?.redirect!=="error")throw new Error("redirects must be disabled");',
  ' appendFileSync('+JSON.stringify(logPath)+',world?"world\\n":"canada\\n");',
  ' if(process.env.NEWS_RATE_LIMIT_FIXTURE==="1")return Response.json({status:"error"},{status:429,headers:{"Retry-After":"3600"}});',
  ' const date=new Date().toISOString().slice(0,19).replace("T"," ")+" +0000";',
  ' const make=(url,title,published=date)=>({url,title,published,language:"en",description:"DO_NOT_EXPOSE",image:"https://fixture.invalid/tracker"});',
  ' return Response.json({status:"ok",news:world?[make("https://www.reuters.com/world/fixture-story","World fixture election result")]:[',
  ' make("https://www.cbc.ca/news/fixture-story?utm_source=tracker#fragment","Fixture maple festival raises community funds"),',
  ' make("https://globalnews.ca/news/fixture-article","Fixture maple festival raises community funds"),',
  ' make("https://www.cbc.ca/news/fixture-other","Fixture maple festival raises community funds"),',
  ' make("https://www.ctvnews.ca/news/fixture-hockey","Fixture hockey team celebrates championship"),',
  ' make("https://cbc.ca.evil.invalid/news/fixture","Bad domain fixture"),',
  ' make("http://cbc.ca/news/insecure","Insecure link fixture"),',
  ' make("https://name:pass@cbc.ca/news/credentialed","Unsafe credential fixture"),',
  ' make("https://www.cbc.ca/news/fixture-old","Stale story fixture","2000-01-01 00:00:00 +0000"),',
  ' make("https://www.cbc.ca/redirect/to-external","Redirect story fixture"),',
  ' make("https://www.cbc.ca/news/fixture-markup","<script>untrusted</script>"),',
  ' ]});',
  '};'
].join("\n"));
const socket=createServer();await new Promise(done=>socket.listen(0,"127.0.0.1",done));const port=socket.address().port;await new Promise(done=>socket.close(done));
const origin="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",GIVER_TRENDING_NEWS_ENABLED:"1",CURRENTS_NEWS_API_KEY:"fixture-only-news-key"};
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
  if(process.env.NEWS_RATE_LIMIT_FIXTURE==="1") {
    const limited=await req("reader","/api/news?region=canada");
    assert.equal(limited.unavailable,true);
    assert.equal((await req("reader","/api/news?region=world")).unavailable,true);
    assert.equal((await req("mutedreader","/api/news?region=canada")).unavailable,true);
    assert.deepEqual((await readFile(logPath,"utf8")).trim().split("\n"),["canada"]);
    console.log("Provider 429 stops both regions and does not retry.");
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
  assert.equal(w.stories[0].articles[0].source,"Reuters");
  assert.deepEqual((await readFile(logPath,"utf8")).trim().split("\n"),["canada","canada","world","world"]);
  const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await context.addCookies([{name:"nl_session",value:tokens.reader,url:origin}]);
  await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await context.newPage();
  await page.goto(origin+"/");
  await page.getByRole("button",{name:"Trending News",exact:true}).click();
  await page.waitForURL("**/news");
  await page.getByRole("heading",{name:"Trending News"}).waitFor();
  await page.getByText("Similar coverage from 2 outlets").waitFor();
  assert.equal(await page.getByRole("link",{name:"Currents News API"}).getAttribute("href"),"https://currentsapi.services/");
  const link=page.getByRole("link",{name:"Fixture maple festival raises community funds",exact:true}).first();
  assert.equal(await link.getAttribute("href"),"https://www.cbc.ca/news/fixture-story");
  assert.match(await link.getAttribute("rel"),/noreferrer/);
  await page.getByRole("button",{name:"🌎 World"}).click();
  await page.getByRole("link",{name:"World fixture election result"}).waitFor();
  await page.getByRole("button",{name:"🇨🇦 Canada"}).click();
  await page.getByText("Similar coverage from 2 outlets").waitFor();
  await page.getByRole("button",{name:"Refresh"}).click();
  await page.getByText("Similar coverage from 2 outlets").waitFor();
  assert.deepEqual((await readFile(logPath,"utf8")).trim().split("\n"),["canada","canada","world","world"]);
  await context.close();
  console.log("News tests passed: adult/session authorization, URL allowlist, muted phrases, source diversity, shared request cache, real mobile navigation and privacy.");
  }
}catch(error){console.error(log.slice(-6000));throw error}
finally{if(browser)await browser.close();app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),pause(2000)]);if(app.exitCode===null)app.kill("SIGKILL");await rm(dir,{recursive:true,force:true})}
