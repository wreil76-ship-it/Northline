// Isolated synthetic accounts, mock providers, no production records or network feeds.
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {mkdtemp,readdir,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {createRequire} from "node:module";
const dir=await mkdtemp(join(tmpdir(),"giver-alert-fixture-")),db=new PGlite(join(dir,"db")),tokens={};
try{
 await db.exec("create table schema_migrations (name text primary key)");
 for(const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()){
  await db.exec(await readFile(join("migrations",name),"utf8"));await db.query("insert into schema_migrations(name) values($1)",[name]);
 }
 for(const handle of ["reader","another","ineligible"]){
  const id=randomUUID();tokens[handle]=randomBytes(32).toString("base64url");
  await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-only','public',now()-interval '48 hours',$4,now()-interval '1 day')",[id,handle,handle+"@fixture.invalid",handle==="ineligible"?"ineligible":"adult"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(tokens[handle]).digest("hex")]);
 }
}finally{await db.close()}
const requestLog=join(dir,"requests.log"),mock=join(dir,"mock.mjs");
await writeFile(mock,`
import {appendFileSync} from "node:fs";
const original=globalThis.fetch;
const now=Date.now();
const at=n=>new Date(now+n).toISOString();
const row=(id,zone,province,area,title,extra={})=>({type:"Feature",id,geometry:{coordinates:[1,2],private:"MARKER"},properties:{feature_id:zone,province,feature_name_en:area,alert_name_en:title,alert_type:"warning",risk_colour_en:"yellow",publication_datetime:at(-3600000),expiration_datetime:at(3600000),status_en:"issued",alert_text_en:"MARKER private text",...extra}});
const weather=[
row("weather-a","fea1-1191","ON","Belleville - Quinte - Northumberland","snowfall warning"),
row("weather-b","fea1-1185","ON","City of Toronto","freezing rain warning",{risk_colour_en:"orange"}),
row("weather-c","fea1-2331","BC","Metro Vancouver","wind warning"),
row("weather-d","fea1-1191","ON","Belleville - Quinte - Northumberland","expired alert",{expiration_datetime:at(-1000)}),
row("weather-e","fea1-1191","ON","Belleville - Quinte - Northumberland","ended alert",{status_en:"ended"}),
row("weather-f","fea1-1191","ON","Belleville - Quinte - Northumberland","<script>MARKER</script>"),
row("https://evil.invalid/","fea1-1191","ON","Belleville - Quinte - Northumberland","unsafe link"),
row("weather-g","fea1-1191","ON","Belleville - Quinte - Northumberland","old update",{status_en:"changed_from"}),
row("weather-h","fea1-1245","ON","Ottawa North - Kanata","rain warning"),
row("weather-i","fea1-1191","ON","Belleville - Quinte - Northumberland","cancelled duplicate"),
row("weather-j","fea1-1191","ON","Belleville - Quinte - Northumberland","cancelled duplicate",{status_en:"ended",publication_datetime:at(-2000)})
];
const road=(id,road,extra={})=>({id,road,district:"TORONTO",planned:1,expired:0,type:"ROAD_CLOSED",subType:"ROAD_CLOSED_CONSTRUCTION",startTime:String(now-60000),endTime:String(now+3600000),description:"MARKER",latitude:43,longitude:-79,contractor:"MARKER",...extra});
const roads=[road("road-a","Fixture Street"),road("road-b","Private Incident",{planned:0}),road("road-c","Old Street",{endTime:String(now-100)}),road("road-d","123 Private Street"),road("road-e","Police Response",{type:"HAZARD"}),road("road-f","Future Street",{startTime:String(now+3600000),endTime:String(now+7200000)})];
globalThis.fetch=async(input,opts)=>{
 const url=new URL(typeof input==="string"||input instanceof URL?input:input.url);
 if(!["api.weather.gc.ca","secure.toronto.ca"].includes(url.hostname)) {
   if(url.hostname==="127.0.0.1"||url.hostname==="localhost")return original(input,opts);
   throw Error("unexpected external host");
 }
 const headers=new Headers(opts?.headers);
 if(opts?.credentials!=="omit"||opts?.redirect!=="error"||opts?.cache!=="no-store"||headers.has("cookie")||headers.has("authorization")||headers.has("referer"))throw Error("private context leaked");
 if(url.hostname==="api.weather.gc.ca"){
  if(url.href!=="https://api.weather.gc.ca/collections/weather-alerts/items?f=json&lang=en&limit=1000&skipGeometry=true")throw Error("unexpected weather query");
  appendFileSync(${JSON.stringify(requestLog)},"weather\\n");
  if(process.env.ALERT_FIXTURE_FAILURE==="1")return Response.json({marker:"MARKER"},{status:503});
  return Response.json({type:"FeatureCollection",features:weather,numberMatched:weather.length,numberReturned:weather.length,links:[{rel:"next",href:"https://evil.invalid/MARKER"}]});
 }
 if(url.href!=="https://secure.toronto.ca/opendata/cart/road_restrictions/v3?format=json")throw Error("unexpected road query");
 appendFileSync(${JSON.stringify(requestLog)},"road\\n");
 return Response.json({Closure:roads});
};
`);
const socket=createServer();await new Promise(done=>socket.listen(0,"127.0.0.1",done));const port=socket.address().port;await new Promise(done=>socket.close(done));
const origin="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",GIVER_LOCAL_ALERTS_ENABLED:process.env.ALERT_FIXTURE_DISABLED==="1"?"0":"1"};
for(const key of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY","FREE_NEWS_API_KEY"])delete env[key];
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
 let healthy=false;for(let n=0;n<150;n++){try{healthy=(await fetch(origin+"/api/health")).ok;if(healthy)break}catch{}await pause(200)}assert.ok(healthy);
 await req(null,"/api/local-alerts",401);await req("ineligible","/api/local-alerts",403);await req("reader","/api/local-alerts?lat=43&lon=-79",400);
 const [a,b]=await Promise.all([req("reader","/api/local-alerts"),req("another","/api/local-alerts")]);
 assert.deepEqual(a,b,"shared, not personalized");
 assert.ok(!JSON.stringify(a).includes("MARKER"));assert.ok(!JSON.stringify(a).includes("evil.invalid"));
 if(process.env.ALERT_FIXTURE_DISABLED==="1"){assert.equal(a.weather.state,"disabled");assert.equal(a.roads.state,"disabled");await assert.rejects(readFile(requestLog));console.log("Flag off, no provider calls.");}
 else if(process.env.ALERT_FIXTURE_FAILURE==="1"){assert.equal(a.weather.state,"unavailable");assert.deepEqual(a.weather.items,[]);assert.equal(a.weather.checkedAt,null);assert.ok(a.roads.items.length);assert.equal(log.includes("MARKER"),false);console.log("Source failure is not an all-clear and other source remains available.");}
 else {
 assert.equal(a.weather.state,"partial");assert.deepEqual(a.weather.items.map(x=>x.id).sort(),["weather-a","weather-b","weather-c","weather-h"]);
 assert.equal(a.weather.items[0].id,"weather-b");
 assert.equal(a.weather.items.find(x=>x.id==="weather-a").sourceUrl,"https://api.weather.gc.ca/collections/weather-alerts/items/weather-a?f=html&lang=en");
 assert.deepEqual(a.roads.items.map(x=>x.id).sort(),["road-a","road-f"]);assert.equal(a.roads.state,"partial");
 assert.ok(a.roads.items.every(x=>Object.keys(x).sort().join(",")==="district,expiresAt,id,road,startsAt"));
 if(process.env.ALERT_FIXTURE_API_ONLY==="1"){console.log("Local alerts API passed: authentication, data minimization, expiry and cancellation, no user queries, partial response and shared cache.");}else{
 const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
 browser=await chromium.launch({headless:true,args:["--no-sandbox"],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await ctx.addCookies([{name:"nl_session",value:tokens.reader,url:origin}]);
 await ctx.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const page=await ctx.newPage();await page.goto(origin+"/cabins/local-news");await page.getByRole("link",{name:"Local Alerts",exact:true}).click();await page.waitForURL("**/local-alerts");
 await page.getByText("snowfall warning",{exact:true}).waitFor();await page.getByText("Fixture Street",{exact:true}).waitFor();
 await page.getByLabel("Province or territory").selectOption("ON");await page.getByLabel("Find an official city or forecast region (optional)").fill("Belleville");
 await page.getByLabel("Select a city or forecast region").selectOption("fea1-1191");
 await page.getByText("snowfall warning",{exact:true}).waitFor();assert.equal(await page.getByText("freezing rain warning",{exact:true}).count(),0);assert.equal(await page.getByText("Fixture Street",{exact:true}).count(),0);
 await page.getByLabel("Find an official city or forecast region (optional)").fill("Ottawa");await page.getByLabel("Select a city or forecast region").selectOption("fea1-1245");await page.getByText("rain warning",{exact:true}).waitFor();
 const refresh=page.waitForResponse(r=>r.url()===origin+"/api/local-alerts"&&r.status()===200);await page.getByRole("button",{name:"Refresh official feeds"}).click();await refresh;
 assert.ok(await page.getByText("This is not Alert Ready", {exact:false}).count());
 assert.ok(await page.getByRole("link",{name:"Read official warning and instructions ↗"}).first().getAttribute("rel").then(x=>x.includes("noreferrer")));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await ctx.close();console.log("Local alerts passed: real mobile navigation, private local city filtering, source links, expiry, safety exclusions, shared cache.");
 }
 }
 if(!process.env.ALERT_FIXTURE_DISABLED)assert.deepEqual((await readFile(requestLog,"utf8")).trim().split("\n").sort(),["road","weather"]);
}catch(error){console.error(log.slice(-5500));throw error}
finally{if(browser)await browser.close();app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),pause(2000)]);if(app.exitCode===null)app.kill("SIGKILL");await rm(dir,{recursive:true,force:true})}
