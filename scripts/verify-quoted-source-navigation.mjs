// Isolated fixture-only web UI and API checks; no production accounts or network.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import sharp from "sharp";
const requireBrowser=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=requireBrowser("playwright");
const historical=process.env.EXPECT_ORIGINAL_LINK_BUG==="1";
const dir=await mkdtemp(join(tmpdir(),"giver-source-navigation-"));
const db=new PGlite(join(dir,"db"));
const users={},posts={},tokens={};
const sourceBody="Original fixture article. https://example.invalid/story?x=1#part #maple";
const sourceText="Original fixture article.";
const photo=await sharp({create:{width:40,height:30,channels:3,background:{r:180,g:25,b:40}}}).png().toBuffer();
const wrappers=["private","blocked","hidden","removed","suspended","ownhidden","ownremoved"];
try{
  await db.exec("create table schema_migrations (name text primary key)");
  for(const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[name]);
  }
  for(const handle of ["viewer","author","quoter","nested","private","blocked","hidden","removed","suspended","mod","filler"]){
    const id=randomUUID();users[handle]=id;
    await db.query(`insert into users(id,handle,display_name,email,password_hash,province,visibility,suspended,role,created_at)
      values($1,$2,$3,$4,'fixture-only','Ontario, Canada',$5,$6,$7,now()-interval '48 hours')`,
      [id,handle,handle.toUpperCase(),handle+"@fixture.invalid",handle==="private"?"approved":"public",handle==="suspended",handle==="mod"?"moderator":"user"]);
  }
  for(const handle of ["viewer","mod"]){
    const token=randomBytes(32).toString("base64url");tokens[handle]=token;
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[users[handle],createHash("sha256").update(token).digest("hex")]);
  }
  const media=randomUUID();
  await db.query("insert into media(id,owner_id,mime,bytes,width,height) values($1,$2,'image/png',decode($3,'base64'),40,30)",
    [media,users.author,photo.toString("base64")]);
  async function post(key,handle,body,opts={}){
    const id=randomUUID();posts[key]=id;
    await db.query(`insert into posts(id,author_id,body,quote_of_id,media_id,province,hidden,removed,created_at)
      values($1,$2,$3,$4,$5,'Ontario, Canada',$6,$7,now()-($8::int*interval '1 minute'))`,
      [id,users[handle],body,opts.quote??null,opts.media??null,opts.hidden??false,opts.removed??false,opts.age??0]);
  }
  await post("source","author",sourceBody,{media,age:200});
  await post("wrapper","quoter","Quoted source navigation fixture",{quote:posts.source,age:100});
  await post("nested","nested","Outer nested quote fixture",{quote:posts.wrapper,age:90});
  for(let i=0;i<9;i++)await post("filler"+i,"filler","Filler "+i+" allows a real scrolling feed to test original link navigation.",{age:10+i});
  // Existing quote fixtures stay on page one; normal Open begins on page two.
  for(let i=0;i<55;i++)await post("older"+i,"filler","Older synthetic feed row "+i,{age:220+i});
  await post("deep","filler","Deep normal conversation fixture",{age:500});
  await post("private","private","PRIVATE secret");
  await post("blocked","blocked","BLOCKED secret");
  await post("hidden","hidden","HIDDEN secret",{hidden:true});
  await post("removed","removed","REMOVED secret",{removed:true});
  await post("suspended","suspended","SUSPENDED secret");
  await post("ownhidden","viewer","OWN HIDDEN secret",{hidden:true});
  await post("ownremoved","viewer","OWN REMOVED secret",{removed:true});
  for(const key of wrappers)await post("wrap-"+key,"quoter","Historical wrapper "+key,{quote:posts[key]});
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[users.viewer,users.blocked]);
}finally{await db.close();}
const socket=createServer();await new Promise(done=>socket.listen(0,"127.0.0.1",done));const port=socket.address().port;await new Promise(done=>socket.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="";app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const delay=ms=>new Promise(done=>setTimeout(done,ms));
let browser;
try{
  let healthy=false;for(let n=0;n<100;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await delay(200);}assert.ok(healthy);
  browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE??process.env.CHROMIUM_EXECUTABLE_PATH});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await context.addCookies([{name:"nl_session",value:tokens.viewer,url:base}]);
  await context.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const page=await context.newPage();
  function card(key){return page.locator("article.post").filter({has:page.locator('a[href="/p/'+posts[key]+'"][aria-label="Open post thread"],a[href="/p/'+posts[key]+'"]:text-is("Open")')});}
  const quoted=card("wrapper").locator(".quote").first();
  function openOriginal(key,handle){return card(key).getByRole("link",{name:"Open original post by @"+handle,exact:true});}
  await page.goto(base);await card("wrapper").waitFor({timeout:30000});
  await quoted.scrollIntoViewIfNeeded();
  if(historical){
    assert.equal(await openOriginal("wrapper","author").count(),0,"No explicit original link exists");
    const header=quoted.locator('a[href="/p/'+posts.source+'"]');
    assert.equal(await header.count(),1,"Historical header link still exists");
    const before=page.url();
    await quoted.locator(".quote-body").click({position:{x:5,y:5}});
    assert.equal(page.url(),before,"Historical body tap did not navigate");
    await header.click();await page.waitForURL("**/p/"+posts.source);
    console.log("REPRODUCED: On release32, tapping quote body leaves user in current feed. Only the author header links to the original, and there is no explicit original-post control.");
    await context.close();
  }else{
    const open=openOriginal("wrapper","author");
    assert.equal(await open.getAttribute("href"),"/p/"+posts.source);
    const rect=await open.boundingBox();assert.ok(rect&&rect.height>=44,"Original link touch target must be 44px tall");
    const author=card("wrapper").getByRole("link",{name:"View @author profile",exact:true});
    assert.equal(await author.getAttribute("href"),"/u/author");
    const body=quoted.locator(".quote-body");
    const outside=body.getByRole("link",{name:"https://example.invalid/story?x=1#part",exact:true});
    assert.equal(await outside.getAttribute("href"),"https://example.invalid/story?x=1#part");
    assert.equal(await outside.getAttribute("target"),"_blank");
    assert.ok((await body.getByRole("link",{name:"#maple",exact:true}).getAttribute("href")).startsWith("/search?q="));
    const before=page.url();
    await quoted.getByRole("button",{name:"Enlarge quoted photo",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"Quoted post photo",exact:true});
    await dialog.waitFor();await dialog.getByRole("button",{name:"Close photo",exact:true}).click();
    assert.equal(page.url(),before,"Photo enlargement must not navigate original");
    await author.click();await page.waitForURL("**/u/author");
    await page.goBack();await page.waitForURL(base+"/");await card("wrapper").waitFor();
    let original=openOriginal("wrapper","author");
    await original.scrollIntoViewIfNeeded();
    const beforeScroll=await page.evaluate(()=>window.scrollY);
    const beforeTop=(await original.boundingBox()).y;
    await original.click();await page.waitForURL("**/p/"+posts.source);await card("source").waitFor();
    assert.equal(await card("wrapper").count(),0);
    await page.goBack();await page.waitForURL(base+"/");await card("wrapper").waitFor();
    await page.waitForFunction(({source,top})=>{
      const link=document.querySelector('a.quote-open[href="/p/'+source+'"]');
      return link && Math.abs(link.getBoundingClientRect().top-top)<100;
    },{source:posts.source,top:beforeTop},{timeout:10000});
    const afterScroll=await page.evaluate(()=>window.scrollY);
    console.log("Home back scroll positions:",beforeScroll,afterScroll);
    assert.equal(await openOriginal("wrapper","author").count(),1,"Back returns to original quote wrapper at its previous visible position");

    // Regular Open: real browser Back from a deep, freshly paginated feed.
    await page.goto(base);await card("wrapper").waitFor();
    await page.getByRole("button",{name:"Load more posts",exact:true}).click();
    const deep=card("deep").getByRole("link",{name:/^Open(?: post thread)?$/});
    await deep.waitFor({timeout:30000});await deep.scrollIntoViewIfNeeded();
    const deepTop=await deep.evaluate(el=>el.getBoundingClientRect().top);
    assert.ok(await page.evaluate(()=>window.scrollY)>0,"deep normal Open must start away from feed top");
    if(await deep.getAttribute("aria-label")==="Open post thread"){
      // Click ordinary text (not the timestamp) and verify the same history
      // restoration marker/anchor as the explicit accessible link.
      await card("deep").getByText("Deep normal conversation fixture",{exact:true}).click();
    }else await deep.click();
    await page.waitForURL(base+"/p/"+posts.deep);
    await page.getByText("Deep normal conversation fixture",{exact:true}).first().waitFor();
    await page.goBack();await page.waitForURL(base+"/");
    await deep.waitFor({timeout:30000});
    await page.waitForFunction(({id,top})=>{
      const link=[...document.querySelectorAll("article.post a")].find(el=>el.getAttribute("href")==="/p/"+id&&(el.getAttribute("aria-label")==="Open post thread"||el.textContent.trim()==="Open"));
      return link&&Math.abs(link.getBoundingClientRect().top-top)<=12;
    },{id:posts.deep,top:deepTop},{timeout:15000});
    await page.waitForFunction(()=>!window.history.state?.giverQuoteReturn,{},{timeout:10000});
    assert.equal(await page.evaluate(()=>Boolean(window.history.state?.giverQuoteReturn)),false,"return marker consumed");

    for(const path of ["/u/quoter","/p/"+posts.wrapper]){
      await page.goto(base+path);await card("wrapper").waitFor();
      original=openOriginal("wrapper","author");
      await original.click();await page.waitForURL("**/p/"+posts.source);await card("source").waitFor();
      await page.goBack();await page.waitForURL(base+path);await card("wrapper").waitFor();
    }
    await page.goto(base+"/p/"+posts.nested);await card("nested").waitFor();
    const nested=openOriginal("nested","quoter");
    assert.equal(await nested.getAttribute("href"),"/p/"+posts.wrapper);
    await nested.click();await page.waitForURL("**/p/"+posts.wrapper);await card("wrapper").waitFor();
    await openOriginal("wrapper","author").click();await page.waitForURL("**/p/"+posts.source);await card("source").waitFor();

    for(const key of wrappers){
      const wrapper="wrap-"+key;
      await page.goto(base+"/p/"+posts[wrapper]);const current=card(wrapper);await current.waitFor();
      const quote=current.locator(".quote-source");
      await quote.getByText("Quoted post unavailable.",{exact:true}).waitFor();
      assert.equal(await quote.getByRole("link").count(),0,"Unavailable quote must have no links");
      assert.equal(await quote.locator("a[href]").count(),0);
      const response=await fetch(base+"/api/posts/"+posts[wrapper],{headers:{cookie:"nl_session="+tokens.viewer}});
      const redacted=(await response.json()).post.quote;
      assert.equal(redacted.unavailable,true,key+" not redacted");
      assert.equal(redacted.authorHandle,"");assert.equal(redacted.mediaId,null);assert.equal(redacted.giphyId,null);
      assert.equal(redacted.body,"Quoted post unavailable.");
    }
    for(const key of ["hidden","removed","suspended"]){
      const raw=await fetch(base+"/api/posts/"+posts["wrap-"+key],{headers:{cookie:"nl_session="+tokens.mod}});
      assert.equal(raw.status,200);
      const redacted=(await raw.json()).post.quote;
      assert.equal(redacted.unavailable,true,"Staff quote card still exposed "+key);
      assert.equal(redacted.authorHandle,"");
    }
    // Access may change after rendering; original route must recheck it.
    await page.goto(base+"/p/"+posts.wrapper);await card("wrapper").waitFor();
    const cookies=await context.cookies(base),csrf=cookies.find(c=>c.name==="nl_csrf")?.value;assert.ok(csrf);
    const block=await context.request.post(base+"/api/users/author/relate",{headers:{origin:base,"x-csrf-token":decodeURIComponent(csrf)},data:{action:"block"}});
    assert.equal(block.status(),200);
    await openOriginal("wrapper","author").click();await page.waitForURL("**/p/"+posts.source);
    await page.getByText("Post not found.",{exact:true}).waitFor();
    assert.equal(await page.getByText(sourceText,{exact:false}).count(),0);
    console.log("FIXED: Mobile Home/Profile/Thread and nested quoted-source navigation links correct original ID; separate author, URL, hashtag, photo controls preserved; Back returns to source surface; unavailable private/blocked/deleted/hidden/suspended sources show no links and current access is checked.");
    await context.close();
  }
}catch(error){console.error(log.slice(-6000));throw error;}
finally{if(browser)await browser.close();app.kill("SIGTERM");await new Promise(done=>{if(app.exitCode!==null)done();else app.once("exit",done);});await rm(dir,{recursive:true,force:true});}
