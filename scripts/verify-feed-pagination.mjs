// Isolated synthetic DB and actual local Next/Chromium entry points, no production accounts or provider traffic.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID,randomBytes,createHash } from "node:crypto";
import { mkdtemp,readdir,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { encodeScrollCursor,decodeScrollCursor } from "../src/lib/scroll-cursor.ts";
const browserRequire=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=browserRequire("playwright");
const ptr={at:"2026-12-27T10:12:30.123456Z",id:randomUUID(),kind:1,actor:randomUUID()};
const now=Date.now(),sealed=encodeScrollCursor("fixture-scope",ptr,now);
assert.deepEqual(decodeScrollCursor("fixture-scope",sealed,now),ptr);
assert.equal(decodeScrollCursor("different-scope",sealed,now),null);
assert.equal(decodeScrollCursor("fixture-scope",sealed,now+30*60*1000),null);
assert.ok(!Buffer.from(sealed,"base64url").includes(Buffer.from(ptr.id)));
const dir=await mkdtemp(join(tmpdir(),"giver-history-fixture-"));
const db=new PGlite(join(dir,"db")),users={},regular=[],cabinIds=[];
const baseTime=Math.floor((Date.now()-3600000)/1000);
function time(i){const sec=new Date((baseTime+Math.floor(i/4))*1000).toISOString().slice(0,19);return sec+"."+["123456","123456","123457","123459"][i%4]+"Z";}
let expectedHome,expectedCabin,deleteId,holdId,privateId,blockedId,keywordId,hiddenId;
async function post(owner,body,i,cabin=null,hidden=false){
  const id=randomUUID();
  await db.query("insert into posts(id,author_id,body,province,created_at,cabin_id,hidden) values($1,$2,$3,'Ontario, Canada',$4,$5,$6)",[id,users[owner].id,body,time(i),cabin,hidden]);
  return id;
}
try{
  await db.exec("create table schema_migrations (name text primary key)");
  for(const f of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){await db.exec(await readFile(join("migrations",f),"utf8"));await db.query("insert into schema_migrations(name) values($1)",[f]);}
  for(const label of ["viewer","author","boosterone","boostertwo","private","blocked","other","owner"]){
    const handle="history"+label,id=randomUUID(),token=randomBytes(32).toString("base64url");
    users[label]={id,handle,token,cookies:new Map([["nl_session",token]])};
    await db.query("insert into users(id,handle,display_name,email,password_hash,province,visibility,role,age_band,age_declared_at,created_at) values($1,$2,$3,$4,'fixture-only','Ontario, Canada',$5,$6,'adult',now(),now()-interval '48 hours')",[id,handle,"Synthetic "+label,handle+"@fixture.invalid",label==="private"?"approved":"public",label==="owner"?"moderator":"user"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
  }
  for(const label of ["author","boosterone","boostertwo","private","blocked"])await db.query("insert into follows(follower_id,followee_id,status) values($1,$2,'accepted')",[users.viewer.id,users[label].id]);
  for(let i=0;i<135;i++)regular.push(await post("author","Synthetic history item "+i+".",i+10));
  privateId=await post("private","Synthetic private target.",12);
  blockedId=await post("blocked","Synthetic blocked target.",13);
  keywordId=await post("author","Synthetic quietword target.",14);
  hiddenId=await post("author","Synthetic hidden target.",15,null,true);
  deleteId=regular[3];holdId=regular[7];
  for(let i=0;i<121;i++)cabinIds.push(await post("author","Synthetic cabin history item "+i+".",i+10,"books"));
  await post("author","Synthetic other cabin only.",19,"hockey");
  for(const label of ["boosterone","boostertwo"])await db.query("insert into boosts(user_id,post_id,created_at) values($1,$2,$3)",[users[label].id,regular[21],time(200)]);
  // Older boost events create a deterministic original suppression across the page boundary.
  await db.query("insert into boosts(user_id,post_id,created_at) values($1,$2,$3)",[users.boosterone.id,regular[18],time(80)]);
  expectedHome=(await db.query("select id from posts where cabin_id is null and not hidden and not removed order by created_at desc,id desc")).rows.map(x=>x.id);
  expectedCabin=(await db.query("select id from posts where cabin_id='books' order by created_at desc,id desc")).rows.map(x=>x.id);
}finally{await db.close();}
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const base="http://127.0.0.1:"+port,env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:users.owner.handle,GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const k of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[k];
let app,browser,log="";
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function start(){
  app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
  app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
  let ready=false;for(let n=0;n<100;n++){try{ready=(await fetch(base+"/api/health")).ok;if(ready)break;}catch{}await delay(200);}assert.ok(ready);
}
async function stop(){if(app?.exitCode===null){app.kill("SIGTERM");await new Promise(r=>app.once("exit",r));}}
async function call(who,path,method="GET",payload,expected=200){
  const jar=who.cookies;const headers={cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin","x-csrf-token":decodeURIComponent(jar.get("nl_csrf")??""),"content-type":"application/json"};
  const r=await fetch(base+path,{method,headers,...(payload===undefined?{}:{body:JSON.stringify(payload)})});
  for(const c of r.headers.getSetCookie()){const part=c.split(";")[0],i=part.indexOf("=");jar.set(part.slice(0,i),part.slice(i+1));}
  const data=await r.json();assert.equal(r.status,expected,method+" "+path.split("?")[0]+" "+JSON.stringify(data).slice(0,200));
  assert.match(r.headers.get("cache-control")??"",/no-store/);return data;
}
const pathWith=(path,cursor)=>path+(path.includes("?")?"&":"?")+"cursor="+encodeURIComponent(cursor);
async function collect(who,path,first){
  let pages=1,items=[...first.posts],next=first.nextCursor;
  while(next){assert.ok(pages++<10,"bounded test pages");const r=await call(who,pathWith(path,next));items.push(...r.posts);next=r.nextCursor;}
  return {items,pages};
}
try{
  await start();
  for(const label of Object.keys(users))await call(users[label],"/api/me");
  const viewer=users.viewer,author=users.author,owner=users.owner;
  const first=await call(viewer,"/api/feed?tab=latest");
  assert.equal(first.posts.length,50);assert.equal(typeof first.nextCursor,"string");
  assert.deepEqual(first.posts.map(p=>p.id),expectedHome.slice(0,50));
  for(const hidden of [hiddenId,privateId,blockedId,holdId])assert.ok(!first.nextCursor.includes(hidden));
  await call(users.other,pathWith("/api/feed?tab=latest",first.nextCursor),"GET",undefined,400);
  await call(viewer,pathWith("/api/feed?tab=following",first.nextCursor),"GET",undefined,400);
  await call(viewer,pathWith("/api/feed?tab=latest&scope=canada",first.nextCursor),"GET",undefined,400);
  await call(viewer,pathWith("/api/feed?tab=latest&location=Ontario",first.nextCursor),"GET",undefined,400);
  await call(viewer,pathWith("/api/feed?tab=latest&location=all",first.nextCursor),"GET",undefined,400);
  await call(viewer,pathWith("/api/cabins/books",first.nextCursor),"GET",undefined,400);
  await call(viewer,pathWith("/api/feed?tab=latest",first.nextCursor.slice(0,-1)+(first.nextCursor.endsWith("A")?"B":"A")),"GET",undefined,400);
  const added=await call(author,"/api/posts","POST",{body:"Synthetic newer inserted after first page"},201);
  await call(author,"/api/posts/"+deleteId,"DELETE",{});
  await call(viewer,"/api/users/"+users.private.handle+"/relate","POST",{action:"unfollow"});
  await call(viewer,"/api/users/"+users.blocked.handle+"/relate","POST",{action:"block"});
  await call(viewer,"/api/keywords","POST",{phrase:"quietword"});
  await call(viewer,"/api/reports","POST",{targetType:"post",postId:holdId,category:"child_safety"},201);
  const report=(await call(owner,"/api/moderation?category=child_safety")).reports[0];
  await call(owner,"/api/admin/child-safety-holds","POST",{action:"create",reportId:report.id,mediaIds:[],authority:"Synthetic authority fixture",rationale:"Synthetic selected evidence fixture",lawfulUntil:new Date(now+3*86400000).toISOString().slice(0,10),reviewOn:new Date(now+86400000).toISOString().slice(0,10),confirmed:true},201);
  const rest=await collect(viewer,"/api/feed?tab=latest",first);
  const excluded=new Set([deleteId,privateId,blockedId,keywordId,holdId,hiddenId]);
  assert.deepEqual(rest.items.map(p=>p.id),expectedHome.filter(id=>!excluded.has(id)),"strict stable chronology across tied microsecond dates, mutations and rechecked privacy");
  assert.ok(rest.items.length>=120&&rest.pages>=3);assert.equal(new Set(rest.items.map(p=>p.id)).size,rest.items.length);
  assert.ok(!rest.items.some(p=>p.id===added.post.id),"newer insert not injected into continuation");
  assert.ok((await call(viewer,"/api/feed?tab=latest")).posts.some(p=>p.id===added.post.id),"newer insert appears on refresh");
  const following=await collect(viewer,"/api/feed?tab=following",await call(viewer,"/api/feed?tab=following"));
  const keys=following.items.map(p=>p.id+":"+(p.boostedBy??""));
  assert.ok(following.items.length>=120&&following.pages>=3);assert.equal(new Set(keys).size,keys.length);
  assert.equal(following.items.filter(p=>p.id===regular[21]).length,2);
  assert.ok(following.items.filter(p=>p.id===regular[21]).every(p=>p.boostedBy));
  assert.ok(!following.items.some(p=>excluded.has(p.id)));
  const firstCabin=await call(viewer,"/api/cabins/books");
  const cabin=await collect(viewer,"/api/cabins/books",firstCabin);
  assert.deepEqual(cabin.items.map(p=>p.id),expectedCabin);assert.equal(cabin.pages,3);
  await call(viewer,pathWith("/api/cabins/hockey",firstCabin.nextCursor),"GET",undefined,400);
  await call(viewer,pathWith("/api/feed?tab=latest",firstCabin.nextCursor),"GET",undefined,400);
  console.log("Synthetic API: stable exact ordering, ties, three pages Home/Cabins/Following, distinct boost events, mutations and visibility, bound opaque cursor.",
    {home:rest.items.length,following:following.items.length,cabin:cabin.items.length});
  browser=await chromium.launch({headless:true,args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
  const context=await browser.newContext({viewport:{width:820,height:720},serviceWorkers:"block"});
  await context.addCookies([{name:"nl_session",value:viewer.token,url:base}]);
  let injectInvalid=false;
  await context.route("**/*",r=>{
    const u=new URL(r.request().url());if(u.origin!==base)return r.abort();
    if(injectInvalid&&u.pathname==="/api/feed"&&u.searchParams.has("cursor")){
      injectInvalid=false;u.searchParams.set("cursor","tampered");return r.continue({url:u.toString()});
    }return r.continue();
  });
  const page=await context.newPage();
  async function anchorCheck(expect){
    const button=page.getByRole("button",{name:"Load more posts",exact:true});await button.scrollIntoViewIfNeeded();
    const last=page.locator("article.post").nth(expect-1);
    const initial=await last.boundingBox(),y=await page.evaluate(()=>scrollY);
    await button.click();await page.waitForFunction(n=>document.querySelectorAll("article.post").length>n,expect);
    const after=await last.boundingBox(),y2=await page.evaluate(()=>scrollY);
    assert.ok(initial&&after&&Math.abs(after.y-initial.y)<=12&&Math.abs(y-y2)<=12,"loading more preserves visible anchor "+JSON.stringify({initial,after,y,y2}));
  }
  await page.goto(base);await page.getByRole("heading",{name:"Home",exact:true}).waitFor();await page.getByRole("button",{name:"Load more posts",exact:true}).waitFor();
  assert.equal(await page.locator("article.post").count(),50);
  await page.getByRole("button",{name:"Load more posts",exact:true}).scrollIntoViewIfNeeded();
  const before=await page.locator("article.post").nth(49).boundingBox();
  injectInvalid=true;await page.getByRole("button",{name:"Load more posts",exact:true}).click();
  await page.getByText("This feed page expired or no longer matches your view.",{exact:false}).waitFor();
  assert.equal(await page.locator("article.post").count(),50,"invalid cursor keeps loaded feed");
  const after=await page.locator("article.post").nth(49).boundingBox();assert.ok(before&&after&&Math.abs(before.y-after.y)<=12);
  await page.getByRole("button",{name:"Try loading more again",exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll("article.post").length===100);
  await anchorCheck(100);assert.ok(await page.locator("article.post").count()>=120);
  await page.getByRole("button",{name:"The Campfire",exact:true}).click();
  await page.getByRole("button",{name:"Load more posts",exact:true}).waitFor();assert.equal(await page.locator("article.post").count(),50);
  await anchorCheck(50);assert.equal(await page.locator("article.post").count(),100);
  await page.goto(base+"/cabins/books");await page.getByRole("button",{name:"Load more posts",exact:true}).waitFor();
  assert.equal(await page.locator("article.post").count(),50);await anchorCheck(50);await anchorCheck(100);assert.equal(await page.locator("article.post").count(),121);
  await context.close();
  // Process-local cursor deliberately expires on restart, without persistent user history.
  const beforeRestart=(await call(viewer,"/api/feed?tab=latest")).nextCursor;
  await stop();await start();
  await call(viewer,pathWith("/api/feed?tab=latest",beforeRestart),"GET",undefined,400);
  assert.equal((await call(viewer,"/api/feed?tab=latest")).posts.length,50);
  console.log("PASS actual local Chromium Latest, Campfire and Cabin Load more + anchor, invalid cursor retry, restart refresh and synthetic API privacy.");
}catch(error){console.error(log.slice(-10000));throw error;}finally{await browser?.close();await stop();await rm(dir,{recursive:true,force:true});}
