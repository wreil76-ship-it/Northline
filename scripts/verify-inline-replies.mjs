// Authentic mobile Chromium UI against an isolated, disposable local database.
// GIPHY interactions are mocked and all other external network traffic is denied.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import sharp from "sharp";

const browserRequire = createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH ?? ".", "package.json"));
const { chromium } = browserRequire("playwright");
const dir = await mkdtemp(join(tmpdir(), "giver-inline-reply-"));
const db = new PGlite(join(dir, "db"));
const token = randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(token).digest("hex");
const fixtures = {};
let rootPost, childPost, restrictedPost;
try {
  await db.exec("create table schema_migrations (name text primary key)");
  for (const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()) {
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations (name) values ($1)",[name]);
  }
  for (const handle of ["viewer","author","childmember","restricted"]) {
    const id=randomUUID(); fixtures[handle]=id;
    await db.query(`insert into users(id,handle,display_name,email,password_hash,province,created_at)
      values($1,$2,$3,$4,'synthetic-fixture-only','Ontario, Canada',now()-interval '48 hours')`,
      [id,handle,handle.toUpperCase(),handle+"@fixture.invalid"]);
  }
  // Synthetic founder fixture only: exercise the real mobile card without
  // activating or assigning anything on a deployed service.
  await db.query("update users set founder_badge=true where id=$1", [fixtures.author]);
  await db.query("update founder_badge_state set initialized=true, slots_claimed=1 where singleton");
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[fixtures.viewer,hash]);
  async function post(handle,body,replyTo=null,control="everyone") {
    const id=randomUUID();
    await db.query(`insert into posts(id,author_id,body,reply_to_id,reply_control,province)
      values ($1,$2,$3,$4,$5,'Ontario, Canada')`,[id,fixtures[handle],body,replyTo,control]);
    return id;
  }
  rootPost=await post("author","Unique fixture root post");
  childPost=await post("childmember","Existing fixture child reply",rootPost);
  restrictedPost=await post("restricted","Restricted fixture post",null,"following");
} finally { await db.close(); }

const socket=createServer(); await new Promise(done=>socket.listen(0,"127.0.0.1",done));
const port=socket.address().port; await new Promise(done=>socket.close(done));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",GIVER_APNS_ENABLED:"0",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIPHY_WEB_KEY:"fixture-only-giphy-key"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_IOS_PICKER_KEY","GIPHY_IOS_FEED_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log=""; app.stdout.on("data",x=>log+=x); app.stderr.on("data",x=>log+=x);
const delay=ms=>new Promise(done=>setTimeout(done,ms));
let browser;
try {
  let healthy=false; for(let n=0;n<100;n++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await delay(200);}
  assert.ok(healthy,"Isolated server did not start");
  const image=await sharp({create:{width:32,height:24,channels:3,background:{r:180,g:20,b:40}}}).png().toBuffer();
  const video=join(dir,"fixture.mp4");
  execFileSync("ffmpeg",["-nostdin","-v","error","-y","-f","lavfi","-i","color=size=160x120:rate=8:color=red","-t","1","-c:v","libx264","-threads","1","-pix_fmt","yuv420p",video]);
  const gifId="InlineGifMock1";
  const gifUrl="https://media.giphy.com/media/"+gifId+"/giphy.gif";
  const gif={id:gifId,type:"gif",rating:"g",title:"Synthetic maple GIF",images:{
    fixed_width_small_still:{url:gifUrl,width:"32",height:"24"},
    fixed_width_still:{url:gifUrl,width:"32",height:"24"},
    fixed_width:{url:gifUrl,width:"32",height:"24"}
  }};
  browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE??process.env.CHROMIUM_EXECUTABLE_PATH});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,reducedMotion:"reduce"});
  await context.addCookies([{name:"nl_session",value:token,url:base}]);
  await context.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin===base) return route.continue();
    if(url.hostname==="api.giphy.com"){
      return route.fulfill({status:200,contentType:"application/json",headers:{"access-control-allow-origin":"*"},body:JSON.stringify({data:[gif],pagination:{total_count:1,count:1,offset:0},meta:{status:200,msg:"OK",response_id:"synthetic"}})});
    }
    if(/^(i|media[0-9]?)\.giphy\.com$/.test(url.hostname)) return route.fulfill({status:200,contentType:"image/png",body:image});
    return route.abort();
  });
  const page=await context.newPage();
  const posted=[];
  page.on("request",request=>{if(request.url()===base+"/api/posts"&&request.method()==="POST")posted.push(request.postDataJSON());});
  function card(text){return page.locator("article.post").filter({hasText:text});}
  function region(handle){return page.getByRole("region",{name:"Reply to @"+handle,exact:true});}
  function replyButton(post){return post.getByRole("button",{name:/^Reply \d+$/});}
  async function assertReplyReady(post,handle) {
    await region(handle).waitFor({state:"hidden"});
    const button=replyButton(post);
    // Do not let a permanently disabled post action get masked by a reload.
    await page.waitForFunction(el=>!el.disabled,await button.elementHandle(),{timeout:10000});
    assert.equal(await button.getAttribute("aria-expanded"),"false");
  }
  async function open(post,handle) {
    const button=replyButton(post);
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await region(handle).getByRole("textbox",{name:"Write a reply",exact:true}).waitFor();
    assert.equal(await button.getAttribute("aria-expanded"),"true");
    return region(handle);
  }
  async function chooseViaButton(box, files) {
    const event=page.waitForEvent("filechooser");
    await box.getByRole("button",{name:"Add photo/video",exact:true}).click();
    await (await event).setFiles(files);
  }
  async function submit(box, expected, parent) {
    const response=page.waitForResponse(r=>r.url()===base+"/api/posts"&&r.request().method()==="POST");
    await box.getByRole("button",{name:"Reply",exact:true}).click();
    const result=await response, data=await result.json();
    assert.equal(result.status(),expected,JSON.stringify(data));
    assert.equal(posted.at(-1).replyToId,parent);
    return data;
  }
  await page.goto(base);
  const root=card("Unique fixture root post");
  await root.waitFor({timeout:30000});
  const founderBadge=root.getByRole("img",{name:"1st 100 founding member",exact:true});
  await founderBadge.waitFor();
  assert.equal(await founderBadge.textContent(),"1st 100");
  assert.equal(await root.locator("h2").getByRole("img",{name:"1st 100 founding member"}).count(),1);
  assert.equal(await card("Restricted fixture post").getByRole("img",{name:"1st 100 founding member"}).count(),0);
  const initialURL=page.url();
  const button=replyButton(root);
  await button.scrollIntoViewIfNeeded();
  const initialScroll=await page.evaluate(()=>window.scrollY);
  let box=await open(root,"author");
  assert.equal(page.url(),initialURL);
  assert.ok(Math.abs(await page.evaluate(()=>window.scrollY)-initialScroll)<40,"Opening inline reply jumped feed scroll");
  assert.equal(await page.getByRole("textbox",{name:"Write a post",exact:true}).count(),1);
  const media=box.getByRole("button",{name:"Add photo/video",exact:true});
  const addGif=box.getByRole("button",{name:"Add GIF",exact:true});
  assert.equal(await media.count(),1);assert.equal(await addGif.count(),1);
  const row=box.locator("[data-composer-media-controls]");
  assert.deepEqual(await row.getByRole("button").allTextContents().then(items=>items.map(t=>t.trim())),["Add photo/video","Add GIF"]);
  const photoBounds=await media.boundingBox(),gifBounds=await addGif.boundingBox();
  assert.ok(photoBounds&&gifBounds&&Math.abs(photoBounds.y-gifBounds.y)<2,"media controls occupy one row");
  assert.ok(photoBounds.height>=44&&gifBounds.height>=44,"accessible touch targets");
  assert.equal(await box.locator('input[type="file"]').count(),1);
  assert.equal(await box.locator('input[type="file"]').isVisible(),false,"native file chooser does not take up space");
  assert.equal(await box.getByText(/This may include personal information/).count(),0,"PII warning only after server flags a reply");
  assert.equal(await box.getByText(/File metadata is removed on upload/).count(),0,"no idle metadata paragraph");
  const hint=box.locator(`[id="${await media.getAttribute("aria-describedby")}"]`);
  assert.match(await hint.textContent(),/four photos, 4 MB each/);
  assert.equal(await hint.evaluate(el=>getComputedStyle(el).position),"absolute","limits available to assistive technology, out of the visual layout");
  assert.ok((await hint.boundingBox()).height<=1.5);
  if(process.env.COMPACT_COMPOSER_SCREENSHOTS){
    await mkdir(process.env.COMPACT_COMPOSER_SCREENSHOTS,{recursive:true});
    await box.evaluate(el=>el.scrollIntoView({block:"center",inline:"nearest"}));
    await box.screenshot({path:join(process.env.COMPACT_COMPOSER_SCREENSHOTS,"reply-390.png"),animations:"disabled"});
  }
  await box.getByRole("textbox",{name:"Write a reply"}).fill("Discardable draft");
  page.once("dialog",d=>d.dismiss());
  await box.getByRole("button",{name:"Cancel",exact:true}).click();
  assert.equal(await box.getByRole("textbox",{name:"Write a reply"}).inputValue(),"Discardable draft");
  page.once("dialog",d=>d.accept());
  await box.getByRole("button",{name:"Cancel",exact:true}).click();
  await box.waitFor({state:"hidden"});
  assert.equal(posted.length,0);
  box=await open(root,"author");
  await box.getByRole("textbox",{name:"Write a reply"}).fill("Inline text fixture reply");
  const plain=await submit(box,201,rootPost);
  assert.equal(plain.post.replyToId,rootPost);
  await root.getByText("Reply posted.",{exact:true}).waitFor();
  await root.getByRole("button",{name:"Reply 2",exact:true}).waitFor();
  await assertReplyReady(root,"author");
  assert.equal(page.url(),initialURL);
  assert.equal(await page.getByText("Inline text fixture reply",{exact:true}).count(),0,"Home must not show reply cards");

  box=await open(root,"author");
  await box.getByRole("button",{name:"Add GIF",exact:true}).click();
  const picker=page.getByRole("dialog",{name:"GIF picker"});
  await picker.getByRole("button",{name:"Synthetic maple GIF",exact:true}).click({timeout:30000});
  await box.getByText("GIF attachment",{exact:true}).waitFor();
  const gifReply=await submit(box,201,rootPost);
  assert.equal(gifReply.post.giphyId,gifId);
  await root.getByRole("button",{name:"Reply 3",exact:true}).waitFor();
  await assertReplyReady(root,"author");

  box=await open(root,"author");
  const draft=box.getByRole("textbox",{name:"Write a reply"});
  await draft.fill("Retain this local draft");
  await chooseViaButton(box,{name:"oversize.png",mimeType:"image/png",buffer:Buffer.alloc(4*1024*1024+1)});
  await box.getByRole("alert").filter({hasText:"Each photo must be 4 MB or smaller."}).waitFor();
  assert.equal(await draft.inputValue(),"Retain this local draft");
  assert.equal(await box.getByAltText("Photo preview").count(),0);
  await draft.fill("");
  await chooseViaButton(box,{name:"fixture.png",mimeType:"image/png",buffer:image});
  await box.getByAltText("Photo preview").waitFor();
  assert.equal(await box.getByRole("button",{name:"Add GIF",exact:true}).isDisabled(),true);
  assert.equal(await box.getByRole("button",{name:"Add photo/video",exact:true}).isEnabled(),true);
  assert.equal(await box.getByRole("alert").count(),0);
  const photo=await submit(box,201,rootPost);
  assert.equal(photo.post.mediaKind,"image");
  assert.ok(photo.post.mediaId);
  await root.getByRole("button",{name:"Reply 4",exact:true}).waitFor();

  box=await open(root,"author");
  await chooseViaButton(box,video);
  await box.getByLabel("Video preview").waitFor();
  assert.equal(await box.getByRole("button",{name:"Add photo/video",exact:true}).isDisabled(),true);
  assert.equal(await box.getByRole("button",{name:"Add GIF",exact:true}).isDisabled(),true);
  const clip=await submit(box,201,rootPost);
  assert.equal(clip.post.mediaKind,"video");
  assert.ok(clip.post.mediaId);
  await root.getByRole("button",{name:"Reply 5",exact:true}).waitFor();
  assert.equal(page.url(),initialURL);

  box=await open(root,"author");
  await box.getByRole("textbox",{name:"Write a reply"}).fill("Synthetic safeguard 212-555-0100");
  const warning=await submit(box,409,rootPost);
  assert.ok(warning.piiFlags.includes("phone"));
  await box.getByRole("button",{name:"Post anyway",exact:true}).waitFor();
  await box.getByText(/^This may include personal information \(/).first().waitFor();
  assert.equal(await box.getByRole("textbox",{name:"Write a reply"}).inputValue(),"Synthetic safeguard 212-555-0100");
  await box.getByRole("textbox",{name:"Write a reply"}).fill("Edited safe draft");
  await box.getByRole("button",{name:"Reply",exact:true}).waitFor();
  assert.equal(await box.getByRole("button",{name:"Post anyway",exact:true}).count(),0);
  assert.equal(await box.getByText(/This may include personal information/).count(),0);
  const retried=await submit(box,201,rootPost);
  assert.equal(retried.post.body,"Edited safe draft");
  await root.getByRole("button",{name:"Reply 6",exact:true}).waitFor();
  await assertReplyReady(root,"author");
  assert.equal(page.url(),initialURL);

  // Hold a real GIF reply request briefly to prove actions are locked during
  // submission but unlocked again after a delayed response without reloading.
  let releaseRequest;
  const requestGate=new Promise(resolve=>{releaseRequest=resolve;});
  await page.route(base+"/api/posts",async route=>{
    if(route.request().method()==="POST") await requestGate;
    await route.continue();
  });
  box=await open(root,"author");
  await box.getByRole("button",{name:"Add GIF",exact:true}).click();
  await page.getByRole("dialog",{name:"GIF picker"}).getByRole("button",{name:"Synthetic maple GIF",exact:true}).click();
  await box.getByText("GIF attachment",{exact:true}).waitFor();
  const response=page.waitForResponse(r=>r.url()===base+"/api/posts"&&r.request().method()==="POST");
  await box.getByRole("button",{name:"Reply",exact:true}).click();
  assert.equal(await replyButton(root).isDisabled(),true);
  releaseRequest();
  assert.equal((await response).status(),201);
  await root.getByRole("button",{name:"Reply 7",exact:true}).waitFor();
  await assertReplyReady(root,"author");
  await page.unroute(base+"/api/posts");
  box=await open(root,"author");
  await box.getByRole("button",{name:"Cancel",exact:true}).click();
  await assertReplyReady(root,"author");
  assert.equal(page.url(),initialURL);

  const restricted=card("Restricted fixture post");
  box=await open(restricted,"restricted");
  await box.getByRole("textbox",{name:"Write a reply"}).fill("Blocked by parent reply policy");
  await submit(box,403,restrictedPost);
  await box.getByRole("alert").waitFor();
  assert.equal(await box.getByRole("alert").textContent(),"The author limited who can reply.");
  assert.equal(await box.getByRole("textbox",{name:"Write a reply"}).inputValue(),"Blocked by parent reply policy");
  page.once("dialog",d=>d.accept()); await box.getByRole("button",{name:"Cancel",exact:true}).click();

  // Open still navigates deliberately; ordinary reply buttons never do.
  await root.getByRole("link",{name:/^Open(?: post thread)?$/}).click();
  await page.waitForURL("**/p/"+rootPost);
  await page.getByText("Inline text fixture reply",{exact:true}).waitFor();
  const initialThread=page.url();
  // A video-only reply has no text to copy; its canonical conversation link
  // must nevertheless be available from the same real PostCard menu.
  assert.equal(clip.post.body,"");
  const videoReply=page.locator("article.post").filter({has:page.locator(`a[aria-label="Open post thread"][href="/p/${clip.post.id}"]`)});
  await videoReply.locator("video").waitFor({state:"attached"});
  await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:base});
  const videoMenu=videoReply.getByRole("button",{name:"More post actions",exact:true});
  await videoMenu.click();
  await videoReply.getByRole("button",{name:"Copy Link",exact:true}).click();
  await videoReply.getByText("Post link copied.",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),"https://joingiver.ca/p/"+clip.post.id);
  assert.equal(page.url(),initialThread);assert.equal(await videoMenu.getAttribute("aria-expanded"),"false");
  box=region("author");
  await box.getByRole("textbox",{name:"Write a reply"}).fill("Direct reply in original thread");
  await submit(box,201,rootPost);
  await page.getByText("Direct reply in original thread",{exact:true}).waitFor();
  const child=card("Existing fixture child reply");
  box=await open(child,"childmember");
  await box.getByRole("textbox",{name:"Write a reply"}).fill("Nested fixture reply");
  await submit(box,201,childPost);
  await child.getByRole("button",{name:"Reply 1",exact:true}).waitFor();
  assert.equal(page.url(),initialThread);
  assert.equal(await page.getByText("Nested fixture reply",{exact:true}).count(),0,"Nested reply should not appear as direct child of root");
  await child.getByRole("link",{name:/^Open(?: post thread)?$/}).click();
  await page.waitForURL("**/p/"+childPost);
  await page.getByText("Nested fixture reply",{exact:true}).waitFor();
  box=region("childmember");
  const images=Array.from({length:4},(_,i)=>({name:`gallery-${i}.png`,mimeType:"image/png",buffer:image}));
  await chooseViaButton(box,images);
  await box.getByAltText("Photo 4 preview").waitFor();
  assert.equal(await box.getByRole("button",{name:"Add photo/video",exact:true}).isDisabled(),true);
  await box.getByRole("button",{name:"Remove photo 2"}).click();
  assert.equal(await box.getByRole("button",{name:"Add photo/video",exact:true}).isEnabled(),true);
  await chooseViaButton(box,images[1]);
  await box.getByAltText("Photo 4 preview").waitFor();
  await box.getByRole("textbox",{name:"Write a reply"}).fill("Four photos fixture");
  const gallery=await submit(box,201,childPost);
  assert.equal(gallery.post.photoIds.length,4);
  assert.equal(new Set(gallery.post.photoIds).size,4);
  const galleryCard=card("Four photos fixture");
  await galleryCard.getByRole("button",{name:"Enlarge photo 4 of 4",exact:true}).waitFor();
  await galleryCard.getByRole("button",{name:"Enlarge photo 4 of 4",exact:true}).click();
  const galleryDialog=page.getByRole("dialog",{name:"Post photo gallery",exact:true});await galleryDialog.waitFor();
  await galleryDialog.getByText("Photo 4 of 4",{exact:true}).waitFor();
  await galleryDialog.getByRole("button",{name:"Close photo gallery",exact:true}).click();
  await context.close();
  console.log("Inline reply mobile UI passed: no navigation or scroll jump, cancel, success/counts, GIF/photo/video, PII and reply-policy errors, direct/nested thread placement.");
} catch(error){console.error(log.slice(-6000));throw error;}
finally {if(browser)await browser.close();app.kill("SIGTERM");await new Promise(done=>{if(app.exitCode!==null)done();else app.once("exit",done);});await rm(dir,{recursive:true,force:true});}
