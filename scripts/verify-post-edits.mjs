import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";

const dir=await mkdtemp(join(tmpdir(),"giver-edit-test-"));
const db=new PGlite(join(dir,"db")), ids={}, tokens={};
const handles=["author","reader","moderator","nomention"];
let old, hidden, removed, ui;
try {
  await db.exec("create table schema_migrations(name text primary key)");
  for(const file of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",file),"utf8"));
    await db.query("insert into schema_migrations values($1)",[file]);
  }
  for(const h of handles){
    ids[h]=randomUUID();tokens[h]=randomBytes(32).toString("base64url");
    await db.query("insert into users(id,handle,display_name,email,password_hash,role,mention_policy,created_at,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-only',$4,$5,now()-interval '2 days','adult',now())",[ids[h],h,h+"@example.invalid",h==="moderator"?"moderator":"user",h==="nomention"?"mentioned":"everyone"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[ids[h],createHash("sha256").update(tokens[h]).digest("hex")]);
  }
  async function fixture(body,age,hide=false,remove=false){
    return (await db.query("insert into posts(author_id,body,created_at,hidden,removed) values($1,$2,clock_timestamp()-($3::int * interval '1 second'),$4,$5) returning id",[ids.author,body,age,hide,remove])).rows[0].id;
  }
  old=await fixture("Expired original",301); hidden=await fixture("Hidden",10,true); removed=await fixture("Removed",10,false,true);
  ui=await fixture("UI original",0);
}finally{await db.close();}
const listener=createServer();
await new Promise(done=>listener.listen(0,"127.0.0.1",done));
const port=listener.address().port;
await new Promise(done=>listener.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const k of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","GIVER_APNS_PRIVATE_KEY","RESEND_API_KEY","GIPHY_WEB_KEY"])delete env[k];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="";app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const csrf=randomBytes(32).toString("base64url");
async function request(actor,path,method="GET",data,expected=200,withCsrf=true) {
  const headers={origin:base,"sec-fetch-site":"same-origin"};
  if(actor)headers.cookie="nl_session="+tokens[actor]+"; nl_csrf="+csrf;
  if(withCsrf && method!=="GET")headers["x-csrf-token"]=csrf;
  if(data!==undefined)headers["content-type"]="application/json";
  const res=await fetch(base+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data)});
  let result;try{result=await res.json();}catch{result={};}
  assert.equal(res.status,expected,method+" "+path+": "+JSON.stringify(result));
  assert.match(res.headers.get("cache-control"),/no-store/);
  return result;
}
let browser;
try{
  for(let i=0;i<150;i++){try{if((await fetch(base+"/api/health")).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
  const create=async(who,body,extra={})=>(await request(who,"/api/posts","POST",{body,...extra},201)).post;
  const path=id=>"/api/posts/"+id;
  const edit=(who,id,body,expected=200,extra={})=>request(who,path(id),"PATCH",{body,...extra},expected);
  const original=await create("author","Christmas typoo #oldtag");
  const reply=await create("reader","Nice post",{replyToId:original.id});
  const quote=await create("reader","Quoting",{quoteOfId:original.id});
  await request("reader",path(original.id)+"/react","POST",{action:"reaction",reaction:"like"});
  await request("reader",path(original.id)+"/react","POST",{action:"bookmark"});
  await request("reader","/api/reports","POST",{postId:original.id,category:"spam",details:"Synthetic report"},201);
  assert.ok(original.editUntil);
  assert.equal((await request("reader",path(original.id))).post.editUntil,null);
  await edit("reader",original.id,"Unauthorized",404);
  await request("author",path(original.id),"PATCH",{body:"No CSRF"},403,false);
  await edit("author",old,"Too late",409);
  await edit("author",hidden,"Hidden change",404);
  await edit("author",removed,"Removed change",404);
  await edit("author","not-an-id","Invalid",404);
  await edit("author",original.id,"a".repeat(2001),400);
  await edit("author",original.id," ",400);
  await edit("author",original.id,"I will kill you.",422);
  await edit("author",original.id,"@nomention hi",403);
  const pii=await edit("author",original.id,"QA number 555-010-1234",409);
  assert.ok(pii.piiFlags.includes("phone"));
  const first=(await edit("author",original.id,"Merry Christmas! #newtag @reader",200,{expectedEditedAt:null})).post;
  assert.ok(first.editedAt);assert.equal(first.id,original.id);assert.equal(first.createdAt,original.createdAt);assert.equal(first.editUntil,original.editUntil);
  assert.equal(first.likeCount,1);assert.equal(first.replyCount,1);
  await edit("author",original.id,"Stale revision",409,{expectedEditedAt:null});
  const second=(await request("author",path(original.id),"POST",{body:"Merry Christmas everyone! #newtag",expectedEditedAt:first.editedAt})).post;
  assert.equal(second.editUntil,original.editUntil);assert.equal(second.createdAt,original.createdAt);
  const viewed=(await request("reader",path(original.id))).post;
  assert.equal(viewed.body,second.body);assert.ok(viewed.editedAt);assert.equal(viewed.bookmarked,true);
  assert.equal(viewed.editUntil,null);assert.ok(!("post_edits" in viewed));
  assert.equal((await request("reader",path(quote.id))).post.quote.body,second.body);
  assert.ok((await request("reader",path(quote.id))).post.quote.editedAt);
  assert.equal((await request("reader",path(reply.id))).post.id,reply.id);
  await request("reader","/api/moderation","GET",undefined,403);
  const report=(await request("moderator","/api/moderation")).reports.find(r=>r.post_id===original.id);
  assert.deepEqual(report.post_edits.map(x=>x.body),[original.body,first.body]);
  const exported=await request("author","/api/export");assert.ok(exported.postEdits.some(e=>e.post_id===original.id&&e.body===original.body));
  const others=await request("reader","/api/export");assert.ok(!others.postEdits.some(e=>e.post_id===original.id));

  if(process.env.PLAYWRIGHT_DRIVER_PATH){
    const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
    browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
    const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await c.addCookies([{name:"nl_session",value:tokens.author,url:base},{name:"nl_csrf",value:csrf,url:base}]);
    const p=await c.newPage();await p.goto(base+"/p/"+ui);
    // Wait for the actual signed-in post menu after hydration. count() before
    // the client renders reports zero and would skip the required interaction.
    const editMenu=p.getByRole("button",{name:"More post actions",exact:true}).first();
    await editMenu.waitFor({state:"visible"});await editMenu.click();
    assert.equal(await editMenu.getAttribute("aria-expanded"),"true");
    await p.getByRole("button",{name:"Edit post",exact:true}).click();
    await p.getByLabel("Edit post text").fill("UI corrected");
    await p.getByRole("button",{name:"Save changes"}).click();
    await p.getByText("UI corrected",{exact:true}).waitFor();
    await p.getByText("· Edited",{exact:true}).waitFor();
    await p.reload();await p.getByText("UI corrected",{exact:true}).waitFor();
    await p.goto(base+"/p/"+old);
    await p.getByText("Expired original",{exact:true}).waitFor();
    assert.equal(await p.getByRole("button",{name:"Edit post",exact:true,includeHidden:true}).count(),0);
    await c.close();
  }
  console.log("Post editing checks passed: ownership, deadline, CSRF, safety, PII, version conflicts, existing reactions/replies, quote label, export and restricted history.");
}catch(error){console.error(log);throw error;}finally{
  if(browser)await browser.close();
  app.kill("SIGTERM");await new Promise(done=>{app.once("exit",done);setTimeout(done,3000).unref();});
  await rm(dir,{recursive:true,force:true});
}
