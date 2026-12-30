// Real local API and mobile browser, synthetic accounts only.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";

const dir = await mkdtemp(join(tmpdir(), "giver-follower-alerts-"));
const db = new PGlite(join(dir, "db"));
const ids = {}, tokens = {};
const trueCrimeDescription="Discuss publicly documented cases using reliable sources. Respect victims and families. No doxxing, graphic content, glorification, vigilantism or speculative suspect naming.";
const handles = ["viewer", "publicactor", "legacyactor", "privateactor", "newactor", "deniedactor", "mutedactor", "blockedactor", "suspendedactor", "ineligibleactor", "otheractor", "deletedactor"];
try {
  await db.exec("create table schema_migrations (name text primary key)");
  for (const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()) {
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[name]);
  }
  for (const handle of handles) {
    ids[handle] = randomUUID();
    tokens[handle] = randomBytes(32).toString("base64url");
    await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,suspended,created_at,age_band,age_declared_at,notifications_seen_at,follower_notifications_seen_at) values($1,$2,$3,$4,'fixture-only',$5,$6,now()-interval '48 hours',$7,now()-interval '2 days',now()-interval '1 day',now()-interval '1 day')",
      [ids[handle],handle,handle.toUpperCase(),handle+"@fixture.invalid",handle==="privateactor"?"approved":"public",
       handle==="suspendedactor",handle==="ineligibleactor"?"ineligible":"adult"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[ids[handle],createHash("sha256").update(tokens[handle]).digest("hex")]);
  }
  await db.query("insert into follows(follower_id,followee_id,status) values($1,$2,'accepted')",[ids.legacyactor,ids.viewer]);
  await db.query("insert into follows(follower_id,followee_id,status) values($1,$2,'accepted'),($1,$3,'accepted')",[ids.viewer,ids.publicactor,ids.otheractor]);
  await db.query("update users set province='Ontario, Canada' where id in ($1,$2,$3)",[ids.viewer,ids.publicactor,ids.otheractor]);
  for (const handle of ["blockedactor","suspendedactor","ineligibleactor","deletedactor"]) {
    await db.query("insert into follows(follower_id,followee_id,status,alert_id,alerted_at) values($1,$2,'accepted',$3,now())",
      [ids[handle],ids.viewer,randomUUID()]);
  }
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[ids.viewer,ids.blockedactor]);
  await db.query("delete from users where id = $1",[ids.deletedactor]);
  await db.query("insert into mutes(muter_id,muted_id) values($1,$2)",[ids.viewer,ids.mutedactor]);
  await db.query("insert into muted_keywords(user_id,phrase) values($1,'hidefixture')",[ids.viewer]);
  for (const handle of ["blockedactor","suspendedactor","ineligibleactor","mutedactor"]) {
    await db.query("insert into posts(author_id,body,cabin_id) values($1,$2,'hockey')",[ids[handle],handle+" fixture"]);
  }
  await db.query("insert into posts(author_id,body,cabin_id,hidden) values($1,'hidden fixture','hockey',true)",[ids.publicactor]);
  await db.query("insert into posts(author_id,body,cabin_id,removed) values($1,'removed fixture','hockey',true)",[ids.publicactor]);
  await db.query("insert into posts(author_id,body,cabin_id) values($1,'hidefixture phrase','hockey')",[ids.publicactor]);
  // Reapply the new additive seed against a populated existing installation.
  await db.query("insert into cabin_members(cabin_id,user_id) values('books',$1)",[ids.legacyactor]);
  const cabinSeedsBefore=(await db.query("select * from cabins order by sort_order,id")).rows;
  const existingMembershipBefore=(await db.query("select * from cabin_members where user_id=$1",[ids.legacyactor])).rows;
  await db.exec(await readFile("migrations/114_true_crime_cabin.sql","utf8"));
  assert.deepEqual((await db.query("select * from cabins order by sort_order,id")).rows,cabinSeedsBefore);
  assert.deepEqual((await db.query("select * from cabin_members where user_id=$1",[ids.legacyactor])).rows,existingMembershipBefore);
  for (const handle of ["blockedactor","suspendedactor","ineligibleactor","mutedactor"]) {
    await db.query("insert into posts(author_id,body,cabin_id) values($1,$2,'true-crime')",[ids[handle],handle+" synthetic case fixture"]);
  }
  await db.query("insert into posts(author_id,body,cabin_id,hidden) values($1,'hidden synthetic case fixture','true-crime',true)",[ids.publicactor]);
  await db.query("insert into posts(author_id,body,cabin_id,removed) values($1,'removed synthetic case fixture','true-crime',true)",[ids.publicactor]);
  await db.query("insert into posts(author_id,body,cabin_id) values($1,'hidefixture synthetic case fixture','true-crime')",[ids.publicactor]);
} finally { await db.close(); }
const socket = createServer();
await new Promise(done=>socket.listen(0,"127.0.0.1",done));
const port=socket.address().port;
await new Promise(done=>socket.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env, DATA_DIR:dir, PORT:String(port), NEXT_TELEMETRY_DISABLED:"1", GIVER_APNS_ENABLED:"0",
  GIVER_ADULT_ELIGIBILITY:"0", PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="";app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const delay=ms=>new Promise(done=>setTimeout(done,ms));
const csrf = randomBytes(32).toString("base64url");
async function req(actor,path,method="GET",body,expected=200) {
  const headers={origin:base,"sec-fetch-site":"same-origin"};
  if (actor) headers.cookie="nl_session="+tokens[actor]+"; nl_csrf="+csrf;
  if (method!=="GET") headers["x-csrf-token"]=csrf;
  if (body) headers["content-type"]="application/json";
  const res=await fetch(base+path,{method,headers,body:body&&JSON.stringify(body)});
  const json=await res.json();
  assert.equal(res.status,expected,method+" "+path+": "+JSON.stringify(json));
  assert.match(res.headers.get("cache-control"),/no-store/);
  return json;
}

let browser;
try {
  let healthy=false;
  for(let n=0;n<150;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await delay(200);}
  assert.ok(healthy);
  const listing=who=>req(who,"/api/cabins");
  const cabin=(who,id="hockey")=>req(who,"/api/cabins/"+id);
  const membership=(who,id,action="POST",expected=200)=>req(who,"/api/cabins/"+id,action,undefined,expected);
  const post=async(who,body,extra={},expected=201)=>req(who,"/api/posts","POST",{body,...extra},expected);
  await req(null,"/api/cabins","GET",undefined,401);
  await req(null,"/api/cabins/hockey","GET",undefined,401);
  await req(null,"/api/cabins/hockey","POST",undefined,403);
  await req("ineligibleactor","/api/cabins","GET",undefined,403);
  await req("viewer","/api/cabins/unknown","GET",undefined,404);
  await membership("viewer","unknown","POST",404);
  const allCabins=(await listing("viewer")).cabins;
  assert.equal(allCabins.length,9);
  assert.deepEqual(allCabins.map(c=>c.id),["canadian-politics","hockey","gaming","cooking","local-news","music","cinema","books","true-crime"]);
  assert.deepEqual(allCabins.find(c=>c.id==="true-crime"),{id:"true-crime",name:"True Crime",description:trueCrimeDescription,icon:"🔎",joined:false});
  assert.deepEqual(allCabins.find(c=>c.id==="books"),{id:"books",name:"Books",description:"Books, reading recommendations, reviews, writing and Canadian authors. Be mindful of spoilers.",icon:"📚",joined:false});
  await post("viewer","Books requires membership",{cabinId:"books"},403);
  assert.deepEqual(allCabins.find(c=>c.id==="cinema"),{id:"cinema",name:"Cinema",description:"Movies, TV shows, reviews, recommendations and everything cinema. Be mindful of spoilers.",icon:"🎬",joined:false});
  await post("viewer","Cinema requires membership",{cabinId:"cinema"},403);
  assert.ok((await listing("viewer")).cabins.every(c=>!c.joined));
  await post("viewer","Not joined",{cabinId:"hockey"},403);
  await req("viewer","/api/cabins/hockey/posts","POST",{body:"Not joined"},403);
  await post("viewer","Invalid cabin",{cabinId:42},400);
  await post("viewer","Unknown cabin",{cabinId:"unknown"},404);
  assert.equal((await membership("publicactor","hockey")).cabin.joined,true);
  assert.equal((await membership("publicactor","hockey")).cabin.joined,true);
  assert.equal((await listing("publicactor")).cabins[0].id,"hockey");
  assert.equal((await cabin("viewer")).cabin.joined,false);
  assert.equal((await listing("viewer")).cabins.find(c=>c.id==="hockey").joined,false);
  const visible=(await req("publicactor","/api/cabins/hockey/posts","POST",{body:"Hockey fixture"},201)).post;
  assert.equal(visible.cabinId,"hockey");assert.equal(visible.cabinName,"Hockey");
  await membership("privateactor","hockey");
  const privatePost=(await post("privateactor","Private hockey fixture",{cabinId:"hockey"})).post;
  const plain=(await post("viewer","General fixture")).post;
  assert.equal(plain.cabinId,null);
  const reply=(await post("viewer","A reply",{replyToId:visible.id})).post;
  assert.equal(reply.cabinId,"hockey");
  const quote=(await post("viewer","Sharing this deliberately",{quoteOfId:visible.id})).post;
  assert.equal(quote.cabinId,null);
  assert.equal(quote.quote.cabinId,"hockey");assert.equal(quote.quote.cabinName,"Hockey");
  await req("otheractor","/api/posts/"+visible.id+"/react","POST",{action:"boost"});
  for(const path of ["/api/feed?tab=latest","/api/feed?tab=following","/api/feed?tab=latest&scope=canada","/api/feed?tab=following&scope=canada"]){
    const feed=(await req("viewer",path)).posts;
    assert.ok(feed.some(p=>p.id===plain.id),path+" should retain regular post");
    assert.ok(feed.some(p=>p.id===quote.id),path+" should retain deliberate quote");
    assert.ok(feed.every(p=>p.cabinId==null),path+" should exclude direct/boosted Cabin posts");
  }
  assert.equal((await req("viewer","/api/posts/"+visible.id)).post.cabinName,"Hockey");
  await post("viewer","Cross-cabin reply",{replyToId:visible.id,cabinId:"gaming"},400);
  let result=await cabin("viewer");
  assert.deepEqual(result.posts.map(p=>p.id),[visible.id]);
  assert.ok(!result.posts.some(p=>p.id===privatePost.id||p.id===reply.id||p.id===plain.id));
  assert.ok(!(await cabin("viewer","gaming")).posts.length);
  await membership("publicactor","hockey","DELETE");
  assert.equal((await cabin("publicactor")).cabin.joined,false);
  await post("publicactor","After leaving",{cabinId:"hockey"},403);
  assert.ok((await cabin("viewer")).posts.some(p=>p.id===visible.id));
  await req("publicactor","/api/posts/"+visible.id,"DELETE");
  assert.equal((await cabin("viewer")).posts.length,0);
  const redacted=(await req("viewer","/api/posts/"+quote.id)).post.quote;
  assert.equal(redacted.unavailable,true);assert.equal(redacted.cabinId,null);assert.equal(redacted.cabinName,null);
  const csrfResult=await fetch(base+"/api/cabins/hockey",{method:"POST",headers:{origin:base,cookie:"nl_session="+tokens.viewer+"; nl_csrf="+csrf}});
  assert.equal(csrfResult.status,403);

  // The new Cabin uses exactly the same protected routes and generic scope
  // rules, including the existing safety filter and private memberships.
  await req(null,"/api/cabins/true-crime","GET",undefined,401);
  await req(null,"/api/cabins/true-crime","POST",undefined,403);
  await req("ineligibleactor","/api/cabins/true-crime","GET",undefined,403);
  assert.equal((await cabin("viewer","true-crime")).cabin.joined,false);
  await post("viewer","Synthetic nonmember case post",{cabinId:"true-crime"},403);
  await req("viewer","/api/cabins/true-crime/posts","POST",{body:"Synthetic nonmember case post"},403);
  assert.equal((await membership("publicactor","true-crime")).cabin.joined,true);
  assert.equal((await membership("publicactor","true-crime")).cabin.joined,true,"idempotent join");
  assert.equal((await cabin("viewer","true-crime")).cabin.joined,false,"another account cannot see member's membership");
  await membership("privateactor","true-crime");
  const crimePrivate=(await post("privateactor","Synthetic private case discussion",{cabinId:"true-crime"})).post;
  const crimePublic=(await req("publicactor","/api/cabins/true-crime/posts","POST",{body:"Synthetic public case discussion #syntheticcasefixture"},201)).post;
  assert.equal(crimePublic.cabinId,"true-crime");assert.equal(crimePublic.cabinName,"True Crime");
  await req("publicactor","/api/cabins/true-crime/posts","POST",{body:"I will kill you."},422);
  await membership("otheractor","true-crime");
  const crimeOther=(await post("otheractor","Synthetic case source discussion #syntheticcasefixture",{cabinId:"true-crime"})).post;
  await membership("viewer","true-crime");
  const crimeOwn=(await post("viewer","Synthetic own case discussion #syntheticcasefixture",{cabinId:"true-crime"})).post;
  await membership("viewer","true-crime","DELETE");
  assert.equal((await cabin("viewer","true-crime")).cabin.joined,false);
  assert.equal((await cabin("otheractor","true-crime")).cabin.joined,true);
  const crimeReply=(await post("viewer","Synthetic respectful reply",{replyToId:crimePublic.id})).post;
  assert.equal(crimeReply.cabinId,"true-crime");
  const crimeQuote=(await post("viewer","Synthetic deliberate case quote",{quoteOfId:crimePublic.id})).post;
  assert.equal(crimeQuote.cabinId,null);assert.equal(crimeQuote.quote.cabinId,"true-crime");assert.equal(crimeQuote.quote.cabinName,"True Crime");
  await req("otheractor","/api/posts/"+crimePublic.id+"/react","POST",{action:"boost"});
  const visibleCrime=(await cabin("viewer","true-crime")).posts;
  assert.deepEqual(new Set(visibleCrime.map(p=>p.id)),new Set([crimePublic.id,crimeOther.id,crimeOwn.id]));
  assert.ok(!visibleCrime.some(p=>p.id===crimePrivate.id||p.id===crimeReply.id||p.id===plain.id));
  assert.equal((await req("viewer","/api/posts/"+crimePublic.id)).post.cabinName,"True Crime");
  assert.ok(!(await cabin("viewer","books")).posts.some(p=>p.cabinId==="true-crime"));
  for(const path of ["/api/feed?tab=latest","/api/feed?tab=following","/api/feed?tab=latest&scope=canada","/api/feed?tab=following&scope=canada"]){
    const feed=(await req("viewer",path)).posts;assert.ok(feed.every(p=>p.cabinId==null));assert.ok(feed.some(p=>p.id===crimeQuote.id),"deliberate quote remains available");
  }
  assert.ok(!(await req("viewer","/api/trending")).tags.some(t=>t.tag==="syntheticcasefixture"),"three Canadian authors' Cabin hashtag is not a trending topic");

  if(process.env.PLAYWRIGHT_DRIVER_PATH) {
    const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
    browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
    // The iPad report showed the server-rendered landing hero with the client
    // stuck in "Opening Giv’er…". Reproduce optional web storage denial, then
    // a hung session request. These browser tests use a tablet viewport and
    // synthetic local data, not an actual iPad or the X browser.
    const tablet=await browser.newContext({viewport:{width:1024,height:768},isMobile:true,hasTouch:true,userAgent:"Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1"});
    await tablet.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    await tablet.addInitScript(() => {
      Object.defineProperty(window,"localStorage",{get(){throw new DOMException("Storage blocked","SecurityError");}});
    });
    const tabletPage=await tablet.newPage();
    await tabletPage.goto(base+"/");
    await tabletPage.getByRole("heading",{name:"Sign in",exact:true}).waitFor();
    await tabletPage.getByRole("textbox",{name:"Email or @username"}).waitFor();
    assert.equal(await tabletPage.getByText("Opening Giv’er…",{exact:true}).count(),0);
    assert.equal(await tabletPage.getByText("General fixture",{exact:true}).count(),0);
    const dismiss=tabletPage.getByRole("button",{name:"Not now",exact:true});
    if(await dismiss.isVisible()) await dismiss.click();
    await tabletPage.getByRole("button",{name:"Light",exact:true}).click();
    assert.equal(await tabletPage.locator("html").getAttribute("data-theme"),"light");
    await tablet.close();
    const stalled=await browser.newContext({viewport:{width:1024,height:768},isMobile:true,hasTouch:true});
    await stalled.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    await stalled.addInitScript(() => {
      const original=window.fetch.bind(window);
      window.fetch=(input,init)=>{
        const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url,location.href);
        if(url.origin===location.origin&&url.pathname==="/api/me") return new Promise(()=>{});
        return original(input,init);
      };
    });
    const stalledPage=await stalled.newPage();
    await stalledPage.goto(base+"/");
    await stalledPage.getByText("Opening Giv’er…",{exact:true}).waitFor();
    await stalledPage.getByRole("heading",{name:"Sign in",exact:true}).waitFor({timeout:20000});
    await stalledPage.getByText(/Could not check your session/).waitFor();
    assert.equal(await stalledPage.getByText("General fixture",{exact:true}).count(),0);
    await stalled.close();
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await context.addCookies([{name:"nl_session",value:tokens.viewer,url:base},{name:"nl_csrf",value:csrf,url:base}]);
    await context.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    const page=await context.newPage();await page.goto(base+"/");
    await page.getByRole("button",{name:/Cabins/}).click();
    await page.getByRole("link",{name:/Cooking/}).click();
    await page.getByRole("button",{name:"Join Cabin"}).click();
    await page.getByRole("button",{name:"Leave Cabin"}).waitFor();
    await page.getByRole("textbox",{name:"Write a post"}).fill("Mobile recipe fixture");
    await page.getByRole("button",{name:"Full Send"}).click();
    await page.getByText("Mobile recipe fixture",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Leave Cabin"}).click();
    await page.getByRole("button",{name:"Join Cabin"}).waitFor();
    await page.getByRole("link",{name:"← Cabins"}).click();
    await page.getByRole("heading",{name:/Cabins/}).first().waitFor();
    await page.getByRole("link",{name:/Cinema/}).click();
    await page.getByRole("heading",{name:/Cinema/}).waitFor();
    await page.getByRole("button",{name:"Join Cabin"}).click();
    await page.getByRole("button",{name:"Leave Cabin"}).waitFor();
    await page.getByRole("textbox",{name:"Write a post"}).fill("Cinema movie discussion fixture");
    await page.getByRole("button",{name:"Full Send"}).click();
    await page.getByText("Cinema movie discussion fixture",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Leave Cabin"}).click();
    await page.getByRole("button",{name:"Join Cabin"}).waitFor();
    await page.getByRole("link",{name:"← Cabins"}).click();
    await page.getByRole("heading",{name:/Cabins/}).first().waitFor();
    await page.getByRole("link",{name:/Books/}).click();
    await page.getByRole("heading",{name:/Books/}).waitFor();
    await page.getByRole("button",{name:"Join Cabin"}).click();
    await page.getByRole("button",{name:"Leave Cabin"}).waitFor();
    await page.getByRole("textbox",{name:"Write a post"}).fill("Books recommendation fixture");
    await page.getByRole("button",{name:"Full Send"}).click();
    await page.getByText("Books recommendation fixture",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Leave Cabin"}).click();
    await page.getByRole("button",{name:"Join Cabin"}).waitFor();
    await page.getByRole("link",{name:"← Cabins"}).click();
    await page.getByRole("heading",{name:/Cabins/}).first().waitFor();
    await page.getByRole("link",{name:/True Crime/}).click();
    await page.waitForURL("**/cabins/true-crime");
    await page.getByRole("heading",{name:/True Crime/}).waitFor();
    await page.getByText(trueCrimeDescription,{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"long safety description fits mobile width");
    await page.getByRole("button",{name:"Join Cabin"}).waitFor();
    assert.equal(await page.getByRole("textbox",{name:"Write a post"}).count(),0);
    const publicCaseCard=page.locator("article.post").filter({hasText:"Synthetic public case discussion"});
    await publicCaseCard.waitFor();assert.equal(await page.getByText("Synthetic private case discussion",{exact:true}).count(),0);
    const caseMenu=publicCaseCard.getByRole("button",{name:"More post actions",exact:true});if(await caseMenu.count())await caseMenu.click();
    await publicCaseCard.getByRole("button",{name:"Report",exact:true}).click();
    await publicCaseCard.locator("select").selectOption("doxxing");
    await publicCaseCard.getByRole("button",{name:"Submit report",exact:true}).click();
    await publicCaseCard.getByText("Report sent. You can follow its status in Safety Center.",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Join Cabin"}).click();
    await page.getByRole("button",{name:"Leave Cabin"}).waitFor();
    await page.getByRole("textbox",{name:"Write a post"}).fill("Synthetic mobile case discussion fixture");
    await page.getByRole("button",{name:"Full Send"}).click();
    await page.getByText("Synthetic mobile case discussion fixture",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Leave Cabin"}).click();
    await page.getByRole("button",{name:"Join Cabin"}).waitFor();
    assert.equal(await page.getByRole("textbox",{name:"Write a post"}).count(),0);
    await page.goto(base+"/");
    await page.getByText("General fixture",{exact:true}).waitFor();
    assert.equal(await page.getByText("Synthetic mobile case discussion fixture",{exact:true}).count(),0);
    assert.equal(await page.getByText("Mobile recipe fixture",{exact:true}).count(),0);
    assert.equal(await page.getByText("Cinema movie discussion fixture",{exact:true}).count(),0);
    assert.equal(await page.getByText("Books recommendation fixture",{exact:true}).count(),0);
    await context.close();
    assert.equal((await cabin("viewer","cooking")).cabin.joined,false);
    assert.equal((await cabin("viewer","cooking")).posts[0].body,"Mobile recipe fixture");
    const cinema=await cabin("viewer","cinema");
    assert.equal(cinema.cabin.joined,false);
    assert.equal(cinema.posts[0].body,"Cinema movie discussion fixture");
    assert.equal(cinema.posts[0].cabinName,"Cinema");
    assert.equal((await cabin("otheractor","cinema")).cabin.joined,false);
    const books=await cabin("viewer","books");
    assert.equal(books.cabin.joined,false);
    assert.equal(books.posts[0].body,"Books recommendation fixture");
    assert.equal(books.posts[0].cabinName,"Books");
    assert.equal((await cabin("otheractor","books")).cabin.joined,false);
    const trueCrime=await cabin("viewer","true-crime");
    assert.equal(trueCrime.cabin.joined,false);
    assert.equal(trueCrime.posts[0].body,"Synthetic mobile case discussion fixture");
    assert.equal(trueCrime.posts[0].cabinName,"True Crime");
    assert.ok((await cabin("otheractor","true-crime")).posts.some(p=>p.id===trueCrime.posts[0].id));
    assert.ok(!(await cabin("viewer","gaming")).posts.length);
  }
  console.log("Nine Cabins checks passed: idempotent seed, private memberships, auth, CSRF, join/leave, post/quote/reply scope, privacy, blocks/mutes, removal, True Crime safety/reporting and mobile UI.");
} catch(error) {
  console.error(log.split("\n").slice(-30).join("\n"));
  throw error;
} finally {
  if(browser) await browser.close();
  app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),delay(2000)]);
  if(app.exitCode===null) app.kill("SIGKILL");
  await rm(dir,{recursive:true,force:true});
}
