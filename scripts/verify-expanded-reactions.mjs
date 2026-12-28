// Isolated pre-upgrade fixture exercising the real API and optional Chromium entry point.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
const dir=await mkdtemp(join(tmpdir(),"giver-expanded-reactions-")), dbPath=join(dir,"db");
const users={}, legacy=["like","love","laugh","wow","sad","cheer"], id=randomUUID(), privateId=randomUUID();
const pending="113_add_angry_skull_reactions.sql";
const db=new PGlite(dbPath);
try {
  await db.exec("create table schema_migrations(name text primary key)");
  for(const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")&&n!==pending).sort()){
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[name]);
  }
  for(const name of ["author","reader","other","blocked","private","cooldown",...legacy]){
    const uid=randomUUID(), token=randomBytes(32).toString("base64url");
    users[name]={id:uid,token,cookies:new Map([["nl_session",token]])};
    await db.query("insert into users(id,handle,display_name,email,password_hash,visibility,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-only',$4,now()-interval '48 hours','adult',now())",[uid,"fixture"+name,name+"@fixture.invalid",name==="private"?"approved":"public"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[uid,createHash("sha256").update(token).digest("hex")]);
  }
  await db.query("insert into posts(id,author_id,body) values($1,$2,'Synthetic reaction test'),($3,$4,'Synthetic private post')",[id,users.author.id,privateId,users.private.id]);
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[users.author.id,users.blocked.id]);
  for(const reaction of legacy)await db.query("insert into likes(user_id,post_id,reaction,created_at) values($1,$2,$3, '2026-01-01T00:00:00Z')",[users[reaction].id,id,reaction]);
  await assert.rejects(db.query("insert into likes(user_id,post_id,reaction) values($1,$2,'angry')",[users.reader.id,id]),/likes_reaction_check/);
} finally { await db.close(); }
const sock=createServer();await new Promise(r=>sock.listen(0,"127.0.0.1",r));const port=sock.address().port;await new Promise(r=>sock.close(r));
const base="http://127.0.0.1:"+port,env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_ADULT_ELIGIBILITY:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="", browser; app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function call(user,path,method="GET",payload,status=200){
  const jar=user?.cookies??new Map(),headers={cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),origin:base,"sec-fetch-site":"same-origin","x-csrf-token":decodeURIComponent(jar.get("nl_csrf")??""),"content-type":"application/json"};
  const response=await fetch(base+path,{method,headers,...(payload===undefined?{}:{body:JSON.stringify(payload)})});
  for(const c of response.headers.getSetCookie()){const part=c.split(";")[0],i=part.indexOf("=");jar.set(part.slice(0,i),part.slice(i+1));}
  assert.equal(response.status,status,method+" "+path);return response.json();
}
const route="/api/posts/"+id;
const set=(user,reaction,status=200,path=route)=>call(user,path+"/react","POST",{action:"reaction",reaction},status);
const counts=Object.fromEntries(legacy.map(v=>[v,1]));
try {
  let healthy=false;for(let i=0;i<100;i++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break}catch{}await pause(250)}assert.ok(healthy);
  for(const u of Object.values(users))await call(u,"/api/me");
  const {author,reader,other,blocked,cooldown}=users;
  let post=(await call(author,route)).post;
  assert.equal(post.likeCount,6);assert.deepEqual(post.reactionCounts,counts);
  for(const value of legacy){
    const row=(await call(users[value],"/api/export")).likes.find(v=>v.post_id===id);
    assert.equal(row.reaction,value);assert.equal(new Date(row.created_at).toISOString(),"2026-01-01T00:00:00.000Z");
  }
  const signedOut={cookies:new Map()};await call(signedOut,"/api/me");
  await set(signedOut,"angry",401);
  await set(blocked,"skull",404);
  await set(reader,"angry",404,"/api/posts/"+privateId);
  await set(reader,"not-supported",400);
  post=(await set(reader,"angry")).post;
  assert.equal(post.reaction,"angry");assert.equal(post.likeCount,7);assert.deepEqual(post.reactionCounts,{...counts,angry:1});assert.equal(post.liked,true);
  assert.equal((await set(reader,"angry")).post.likeCount,7);
  post=(await set(other,"skull")).post;assert.equal(post.reaction,"skull");assert.equal(post.likeCount,8);assert.deepEqual(post.reactionCounts,{...counts,angry:1,skull:1});
  const inbox=await call(author,"/api/notifications");
  assert.ok(inbox.items.some(n=>n.postId===id&&n.reaction==="angry"));
  assert.ok(inbox.items.some(n=>n.postId===id&&n.reaction==="skull"));
  assert.equal((await call(other,"/api/export")).likes[0].reaction,"skull");
  // Use actual web entry point, accessible chooser, keyboard and 320px viewport.
  if(process.env.PLAYWRIGHT_DRIVER_PATH){
    const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
    browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
    const ctx=await browser.newContext({viewport:{width:320,height:800},isMobile:true,hasTouch:true,serviceWorkers:"block"});
    await ctx.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
    await ctx.addCookies([{name:"nl_session",value:reader.token,url:base}]);
    const page=await ctx.newPage();await page.goto(base+"/p/"+id);
    const choose=page.getByRole("button",{name:"Choose a reaction",exact:true});
    await page.getByRole("button",{name:"Angry, 8 total reactions",exact:true}).waitFor();
    await choose.click();
    const picker=page.getByRole("group",{name:"Post reactions"});assert.equal(await picker.getByRole("button").count(),8);
    const rect=await picker.boundingBox();assert.ok(rect&&rect.x>=0&&rect.x+rect.width<=320,"picker fits narrow viewport");
    for(const option of await picker.getByRole("button").all()){
      const target=await option.boundingBox();assert.ok(target&&target.width>=44&&target.height>=44,"44px touch target");
    }
    assert.equal(await picker.getByRole("button",{name:"Angry, 1 reactions",exact:true}).getAttribute("aria-pressed"),"true");
    await page.keyboard.press("Escape");assert.equal(await picker.isVisible(),false);assert.equal(await choose.evaluate(el=>document.activeElement===el),true);
    await choose.click();
    await picker.getByRole("button",{name:"Skull, 1 reactions",exact:true}).click();
    await page.getByRole("button",{name:"Skull, 8 total reactions",exact:true}).waitFor();
    assert.equal((await call(reader,route)).post.reaction,"skull");
    await page.reload();await page.getByRole("button",{name:"Skull, 8 total reactions",exact:true}).waitFor();
    await choose.click();await picker.getByRole("button",{name:"Skull, 2 reactions",exact:true}).click();
    await page.getByRole("button",{name:"Like, 7 total reactions",exact:true}).waitFor();
    await ctx.close();
  } else {
    post=(await set(reader,"skull")).post;assert.equal(post.likeCount,8);assert.deepEqual(post.reactionCounts,{...counts,skull:2});
    assert.equal((await set(reader,null)).post.likeCount,7);
  }
  assert.equal((await set(reader,null)).post.reaction,null);
  const legacyLike=await call(reader,route+"/react","POST",{action:"like"});
  assert.equal(legacyLike.post.reaction,"like");assert.equal(legacyLike.post.likeCount,8);
  assert.equal((await call(reader,route+"/react","POST",{action:"like"})).post.likeCount,7);
  for(let i=0;i<8;i++)await set(cooldown,i%2?"skull":"angry");
  await set(cooldown,"angry",429);assert.equal((await set(cooldown,null)).active,false);
  assert.equal((await call(author,route)).post.likeCount,7);
  console.log("PASS: prior six reactions preserved; new selections, counts, notifications, export, visibility, legacy toggle, cooldown and undo"+(browser?", phone viewport and keyboard.":"."));
} catch(e){console.error(log);throw e;}
finally {
  await browser?.close();
  if(app.exitCode===null){app.kill("SIGTERM");await new Promise(r=>app.once("exit",r));}
  const check=new PGlite(dbPath);
  try {
    // Old schema stays available through app rollback, without destructive rewriting.
    // A strict down-migration must fail while non-legacy rows exist.
    assert.equal((await check.query("select reaction from likes where user_id=$1 and post_id=$2",[users.other.id,id])).rows[0]?.reaction,"skull");
    await assert.rejects(check.query("update likes set reaction='invalid' where user_id=$1 and post_id=$2",[users.other.id,id]),/likes_reaction_check/);
  } finally {await check.close();await rm(dir,{recursive:true,force:true});}
}
