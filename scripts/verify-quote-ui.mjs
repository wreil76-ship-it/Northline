// Local synthetic fixture only. Actual mobile UI on historical and repaired source.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import sharp from "sharp";

const historical=process.env.EXPECT_QUOTE_BUG==="1";
const browserRequire=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=browserRequire("playwright");
const dir=await mkdtemp(join(tmpdir(),"giver-quote-fixtures-"));
const db=new PGlite(join(dir,"db"));
const token=randomBytes(32).toString("base64url"), outsiderToken=randomBytes(32).toString("base64url");
const hash=x=>createHash("sha256").update(x).digest("hex");
const fixtures={},posts={};
const rootBody="Unique quote fixture source",privateBody="Private approved fixture must not leak";
const gifId="QuoteGifMock1",sourceGif="QuoteGifSource1";
try {
  await db.exec("create table schema_migrations (name text primary key)");
  for(const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[name]);
  }
  for(const handle of ["viewer","outsider","author","restricted","privateauthor","privateallowed","blockedauthor","raceauthor","filler"]){
    const id=randomUUID();fixtures[handle]=id;
    await db.query(`insert into users(id,handle,display_name,email,password_hash,province,visibility,created_at)
      values($1,$2,$3,$4,'fixture-only','Ontario, Canada',$5,now()-interval '48 hours')`,
      [id,handle,handle.toUpperCase(),handle+"@fixture.invalid",handle.startsWith("private")?"approved":"public"]);
  }
  await db.query("insert into sessions(user_id,token_hash) values($1,$2),($3,$4)",[fixtures.viewer,hash(token),fixtures.outsider,hash(outsiderToken)]);
  async function post(key,handle,body,opts={}){
    const id=randomUUID();posts[key]=id;
    await db.query(`insert into posts(id,author_id,body,reply_control,province,hidden,removed,giphy_id,created_at)
      values($1,$2,$3,$4,'Ontario, Canada',$5,$6,$7,now()-($8::int*interval '1 minute'))`,
      [id,fixtures[handle],body,opts.control??"everyone",opts.hidden??false,opts.removed??false,opts.gif??null,opts.age??0]);
  }
  await post("root","author",rootBody,{age:120,gif:sourceGif});
  for(let i=0;i<10;i++)await post("filler"+i,"filler","Filler post number "+i+". Local fixture for scrolling.",{age:10+i});
  await post("restricted","restricted","Fixture limited replies",{control:"following"});
  await post("private","privateauthor","Unapproved private fixture");
  await post("allowed","privateallowed",privateBody);
  await post("blocked","blockedauthor","Blocked fixture");
  await post("race","raceauthor","Fixture access changes while composing");
  await post("hidden","viewer","Own hidden fixture",{hidden:true});
  await post("removed","viewer","Own removed fixture",{removed:true});
  await db.query("insert into follows(follower_id,followee_id,status) values($1,$2,'accepted')",[fixtures.viewer,fixtures.privateallowed]);
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[fixtures.viewer,fixtures.blockedauthor]);
  await db.query("insert into bookmarks(user_id,post_id) values($1,$2)",[fixtures.viewer,posts.root]);
}finally{await db.close();}

const socket=createServer();await new Promise(done=>socket.listen(0,"127.0.0.1",done));
const port=socket.address().port;await new Promise(done=>socket.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIPHY_WEB_KEY:"fixture-only-giphy-key"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_IOS_PICKER_KEY","GIPHY_IOS_FEED_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="";app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const delay=ms=>new Promise(done=>setTimeout(done,ms));
let browser;
try{
  let healthy=false;for(let n=0;n<100;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await delay(200);}
  assert.ok(healthy,"Isolated server did not start");
  const image=await sharp({create:{width:32,height:24,channels:3,background:{r:180,g:20,b:40}}}).png().toBuffer();
  const video=join(dir,"fixture.mp4");
  execFileSync("ffmpeg",["-nostdin","-v","error","-y","-f","lavfi","-i","color=size=160x120:rate=8:color=red","-t","1","-c:v","libx264","-threads","1","-pix_fmt","yuv420p",video]);
  function fakeGif(id,title){
    const url="https://media.giphy.com/media/"+id+"/giphy.gif";
    return {id,type:"gif",rating:"g",title,images:{fixed_width_small_still:{url,width:"32",height:"24"},
      fixed_width_still:{url,width:"32",height:"24"},fixed_width:{url,width:"32",height:"24"}}};
  }
  browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE??process.env.CHROMIUM_EXECUTABLE_PATH});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,reducedMotion:"reduce"});
  await context.addCookies([{name:"nl_session",value:token,url:base}]);
  await context.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin===base)return route.continue();
    if(url.hostname==="api.giphy.com"){
      const gif=fakeGif(gifId,"Synthetic attachment GIF"),source=fakeGif(sourceGif,"Synthetic quoted source GIF");
      const data=url.pathname.includes("trending")||url.pathname.includes("search")?[gif]:[gif,source];
      return route.fulfill({status:200,contentType:"application/json",headers:{"access-control-allow-origin":"*"},
        body:JSON.stringify({data,pagination:{total_count:data.length,count:data.length,offset:0},meta:{status:200,msg:"OK",response_id:"fixture"}})});
    }
    if(/^(i|media[0-9]?)\.giphy\.com$/.test(url.hostname))return route.fulfill({status:200,contentType:"image/png",body:image});
    return route.abort();
  });
  const page=await context.newPage();
  function sourceCard(id){return page.locator("article.post").filter({has:page.locator('a[href="/p/'+id+'"][aria-label="Open post thread"],a[href="/p/'+id+'"]:text-is("Open")')});}
  function quoteRegion(handle){return page.getByRole("region",{name:"Quote @"+handle,exact:true});}
  async function chooseQuote(post){
    const menu=post.getByRole("button",{name:"More post actions",exact:true});
    if(await menu.count())await menu.click();
    const button=post.getByRole("button",{name:"Quote",exact:true});
    await button.click();return post.getByRole("button",{name:"Quote",exact:true,includeHidden:true});
  }
  async function openQuote(post,handle){
    const button=await chooseQuote(post);
    const box=quoteRegion(handle);
    await box.getByRole("textbox",{name:"Write a quote",exact:true}).waitFor({timeout:30000});
    assert.equal(await button.getAttribute("aria-expanded"),"true");
    return box;
  }
  async function cancel(box,withDraft=false){
    if(withDraft)page.once("dialog",d=>d.accept());
    await box.getByRole("button",{name:"Cancel",exact:true}).click();
    await box.waitFor({state:"hidden"});
  }
  async function submit(box,parent,expected=201){
    const response=page.waitForResponse(r=>r.url()===base+"/api/posts"&&r.request().method()==="POST");
    await box.getByRole("button",{name:"Post quote",exact:true}).click();
    const result=await response,data=await result.json(),payload=result.request().postDataJSON();
    assert.equal(result.status(),expected,JSON.stringify(data));
    assert.equal(payload.quoteOfId,parent);assert.ok(!payload.replyToId);
    if(expected===201){assert.equal(data.post.quote.id,parent);assert.equal(data.post.replyToId,null);}
    return data;
  }
  const jsonHeaders=async()=>{
    const cookies=await context.cookies(base),csrf=cookies.find(c=>c.name==="nl_csrf")?.value;
    assert.ok(csrf,"Browser did not receive CSRF token");
    return {origin:base,"x-csrf-token":decodeURIComponent(csrf),"content-type":"application/json"};
  };
  async function apiQuote(parent,body,expected){
    const r=await context.request.post(base+"/api/posts",{headers:await jsonHeaders(),data:{quoteOfId:parent,body}});
    const d=await r.json();assert.equal(r.status(),expected,JSON.stringify(d));return d;
  }
  await page.goto(base);
  let root=sourceCard(posts.root);await root.waitFor({timeout:30000});
  const url=page.url();
  const more=root.getByRole("button",{name:"More post actions",exact:true});
  const quoteButton=await more.count()?more:root.getByRole("button",{name:"Quote",exact:true});await quoteButton.scrollIntoViewIfNeeded();
  const y=await page.evaluate(()=>window.scrollY);
  const beforeQuote=await root.evaluate(el=>({bottom:el.getBoundingClientRect().bottom,height:window.innerHeight}));
  assert.ok(y>500,"Fixture must scroll substantially before quoting");
  if(historical){
    await quoteButton.click();
    const preview=page.locator(".composer .quote");await preview.waitFor();
    assert.match(await preview.textContent(),/Quoting @author:/);
    assert.equal(await quoteRegion("author").count(),0);
    assert.equal(page.url(),url);
    const top=await page.locator(".composer .quote").boundingBox();
    assert.ok(top&&top.y+top.height<0,"Historical Home quote opened offscreen");
    for(const path of ["/u/author","/search?q="+encodeURIComponent(rootBody),"/bookmarks","/p/"+posts.root]){
      await page.goto(base+path);root=sourceCard(posts.root);await root.waitFor();
      await root.getByRole("button",{name:"Quote",exact:true}).click();
      assert.equal(await page.locator(".composer .quote").count(),0,"Historical Quote button did not open a composer on "+path);
      assert.equal(await quoteRegion("author").count(),0);
    }
    const good=await apiQuote(posts.root,"Historical API quote proves server works",201);
    assert.equal(good.post.quote.body,rootBody);
    await apiQuote(posts.private,"Cannot quote unapproved private",404);
    await apiQuote(posts.blocked,"Cannot quote blocked",404);
    console.log("REPRODUCED historic bug: Home Quote opens offscreen top composer; Profile/Search/Bookmarks/Thread Quote silently no-ops. Visible-source API quote succeeds and private/blocked targets denied.");
    await context.close();
  }else{
    let box=await openQuote(root,"author");
    assert.equal(page.url(),url);
    const afterQuoteScroll=await page.evaluate(()=>window.scrollY);
    if(await more.count()&&Math.abs(afterQuoteScroll-y)>=40){
      const input=box.getByRole("textbox",{name:"Write a quote",exact:true});
      assert.ok(beforeQuote.bottom>=beforeQuote.height-100,"quote must not jump if inline editor already starts within viewport");
      assert.ok(await input.evaluate(el=>{const r=el.getBoundingClientRect();return r.bottom>0&&r.top<window.innerHeight;}),"intentional offscreen quote reveal makes editor reachable");
    }else assert.ok(Math.abs(afterQuoteScroll-y)<40,"Quote open jumped scroll");
    await box.getByRole("textbox",{name:"Write a quote"}).fill("Inline quote fixture comment");
    const plain=await submit(box,posts.root);
    await root.getByText("Quote posted.",{exact:false}).waitFor();
    assert.equal(page.url(),url);
    const created=sourceCard(plain.post.id);
    await created.getByText(rootBody,{exact:true}).waitFor();
    assert.equal(plain.post.quote.giphyId,sourceGif);
    await created.scrollIntoViewIfNeeded();
    await created.getByAltText("Synthetic quoted source GIF").waitFor({timeout:30000});

    box=await openQuote(root,"author");
    await box.getByRole("button",{name:"Add GIF",exact:true}).click();
    await page.getByRole("dialog",{name:"GIF picker"}).getByRole("button",{name:"Synthetic attachment GIF",exact:true}).click();
    await box.getByText("GIF attachment",{exact:true}).waitFor();
    assert.equal((await submit(box,posts.root)).post.giphyId,gifId);

    box=await openQuote(root,"author");
    await box.locator('input[type="file"]').setInputFiles({name:"fixture.png",mimeType:"image/png",buffer:image});
    await box.getByAltText("Photo preview").waitFor();
    assert.equal((await submit(box,posts.root)).post.mediaKind,"image");

    box=await openQuote(root,"author");
    await box.locator('input[type="file"]').setInputFiles(video);
    await box.getByLabel("Video preview").waitFor();
    assert.equal((await submit(box,posts.root)).post.mediaKind,"video");

    for(const path of ["/u/author","/search?q="+encodeURIComponent(rootBody),"/bookmarks","/p/"+posts.root]){
      await page.goto(base+path);root=sourceCard(posts.root);await root.waitFor();
      const before=page.url();box=await openQuote(root,"author");assert.equal(page.url(),before);
      if(path.startsWith("/u/")||path.startsWith("/p/")){
        await box.getByRole("textbox",{name:"Write a quote"}).fill("Quote from "+path.slice(1,2));
        const result=await submit(box,posts.root);
        const link=root.getByRole("link",{name:"Open your quote",exact:true});
        await link.waitFor();assert.equal(await link.getAttribute("href"),"/p/"+result.post.id);
      }else await cancel(box);
    }
    await page.goto(base+"/p/"+posts.root);root=sourceCard(posts.root);await root.waitFor();
    const reply=page.getByRole("region",{name:"Reply to @author",exact:true});
    await reply.getByRole("textbox",{name:"Write a reply"}).fill("Draft to retain");
    page.once("dialog",d=>d.dismiss());await chooseQuote(root);
    assert.equal(await reply.getByRole("textbox",{name:"Write a reply"}).inputValue(),"Draft to retain");
    page.once("dialog",d=>d.accept());box=await openQuote(root,"author");
    await box.getByRole("textbox",{name:"Write a quote"}).fill("Quote safeguard 212-555-0100");
    const warning=await submit(box,posts.root,409);assert.ok(warning.piiFlags.includes("phone"));
    await box.getByRole("button",{name:"Post anyway",exact:true}).waitFor();
    await box.getByRole("textbox",{name:"Write a quote"}).fill("Safe draft");
    await box.getByRole("button",{name:"Post quote",exact:true}).waitFor();await cancel(box,true);

    await page.goto(base+"/p/"+posts.race);
    const race=sourceCard(posts.race);await race.waitFor();box=await openQuote(race,"raceauthor");
    await box.getByRole("textbox",{name:"Write a quote"}).fill("Access changed draft");
    const block=await context.request.post(base+"/api/users/raceauthor/relate",{headers:await jsonHeaders(),data:{action:"block"}});
    assert.equal(block.status(),200);
    await submit(box,posts.race,404);await box.getByRole("alert").waitFor();
    assert.equal(await box.getByRole("textbox",{name:"Write a quote"}).inputValue(),"Access changed draft");await cancel(box,true);

    for(const parent of [posts.private,posts.blocked,posts.removed,posts.hidden])await apiQuote(parent,"Ineligible target fixture",404);
    const approved=await apiQuote(posts.allowed,"Approved source quote",201);
    assert.equal(approved.post.quote.body,privateBody);
    const outsider=await fetch(base+"/api/posts/"+approved.post.id,{headers:{"cookie":"nl_session="+outsiderToken}});
    assert.equal(outsider.status,200);
    const redacted=(await outsider.json()).post.quote;
    assert.equal(redacted.unavailable,true);assert.equal(redacted.authorHandle,"");assert.equal(redacted.mediaId,null);
    assert.ok(!JSON.stringify(redacted).includes(privateBody));
    const limited=await apiQuote(posts.restricted,"Public source with reply limitation",201);
    assert.equal(limited.post.quote.id,posts.restricted);
    console.log("FIXED: Mobile Home/Profile/Search/Bookmarks/Thread Quote opens inline, posts and renders source, supports GIF/photo/video, protects drafts and PII, denies blocked/private/deleted/hidden targets, and redacts private source for nonapproved viewers.");
    await context.close();
  }
}catch(error){console.error(log.slice(-6000));throw error;}
finally{if(browser)await browser.close();app.kill("SIGTERM");await new Promise(done=>{if(app.exitCode!==null)done();else app.once("exit",done);});await rm(dir,{recursive:true,force:true});}
