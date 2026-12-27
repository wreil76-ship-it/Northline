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
const dir=await mkdtemp(join(tmpdir(),"giver-profile-photo-"));
const db=new PGlite(join(dir,"db"));
const users={},tokens={},avatars={},galleryPosts={},galleryMedia={};
const photo=await sharp({create:{width:512,height:512,channels:3,background:{r:180,g:25,b:40}}}).webp().toBuffer();
try{
  await db.exec("create table schema_migrations (name text primary key)");
  for(const name of (await readdir("migrations")).filter(n=>n.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[name]);
  }
  for(const handle of ["viewer","author","private","approved","blocked","suspended","empty","broken","removed"]){
    const id=randomUUID();users[handle]=id;
    await db.query(`insert into users(id,handle,display_name,email,password_hash,province,visibility,suspended,created_at)
      values($1,$2,$3,$4,'fixture-only','Ontario, Canada',$5,$6,now()-interval '48 hours')`,
      [id,handle,handle.toUpperCase(),handle+"@fixture.invalid",["private","approved"].includes(handle)?"approved":"public",handle==="suspended"]);
    if(handle!=="empty"){
      const avatar=randomUUID();avatars[handle]=avatar;
      await db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped) values($1,$2,'image/webp',decode($3,'base64'),512,512,true)",[avatar,id,handle==="broken"?Buffer.from("invalid").toString("base64"):photo.toString("base64")]);
      await db.query("update users set avatar_id=$1 where id=$2",[avatar,id]);
    }
    const token=randomBytes(32).toString("base64url");tokens[handle]=token;
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
  }
  await db.query("insert into follows(follower_id,followee_id,status) values($1,$2,'accepted')",[users.viewer,users.approved]);
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2)",[users.viewer,users.blocked]);
  async function seedGallery(key,handle,statuses,{hidden=false,removed=false}={}){
    const ids=[];
    for(let i=0;i<statuses.length;i++){
      const id=randomUUID(),pixels=await sharp({create:{width:512,height:384,channels:3,background:{r:40+i*40,g:90+i*20,b:170-i*30}}}).webp().toBuffer();
      await db.query("insert into media(id,owner_id,mime,bytes,width,height,metadata_stripped,review_status) values($1,$2,'image/webp',decode($3,'base64'),512,384,true,$4)",[id,users[handle],pixels.toString("base64"),statuses[i]]);
      ids.push(id);
    }
    const post=randomUUID();galleryPosts[key]=post;galleryMedia[key]=ids;
    await db.query("insert into posts(id,author_id,body,media_id,hidden,removed) values($1,$2,$3,$4,$5,$6)",[post,users[handle],"Synthetic "+key+" gallery",ids[0],hidden,removed]);
    for(let i=1;i<ids.length;i++)await db.query("insert into post_photos(post_id,media_id,position) values($1,$2,$3)",[post,ids[i],i+1]);
  }
  await seedGallery("four","author",["approved","approved","approved","approved"]);
  await seedGallery("partial","author",["approved","pending","approved","rejected"]);
  await seedGallery("single","author",["approved"]);
  await seedGallery("hidden","author",["approved","approved"],{hidden:true});
  await seedGallery("removed","author",["approved","approved"],{removed:true});
  await seedGallery("blocked","blocked",["approved","approved"]);
  await seedGallery("private","private",["approved","approved"]);
  await seedGallery("revocation","approved",["approved","approved"]);
  galleryPosts.quote=randomUUID();
  await db.query("insert into posts(id,author_id,body,quote_of_id) values($1,$2,'Synthetic quote gallery',$3)",[galleryPosts.quote,users.viewer,galleryPosts.four]);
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
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await context.addCookies([{name:"nl_session",value:tokens.viewer,url:base}]);
  const mediaRequests=[];let failMedia=null,delayMedia=null;
  await context.route("**/*",async r=>{
    const u=new URL(r.request().url());if(u.origin!==base)return r.abort();
    if(u.pathname.startsWith("/api/media/")){
      const id=u.pathname.split("/").at(-1),kind=r.request().resourceType();mediaRequests.push({id,kind});
      if(kind==="fetch"&&id===failMedia)return r.fulfill({status:404,contentType:"application/json",body:'{"error":"Photo unavailable."}'});
      if(kind==="fetch"&&id===delayMedia){await delay(500);return r.continue().catch(()=>undefined);}
    }
    return r.continue();
  });
  const page=await context.newPage();
  const trigger=handle=>page.getByRole("button",{name:"Enlarge "+handle.toUpperCase()+" profile picture",exact:true});
  async function open(handle){
    await page.goto(base+"/u/"+handle);
    await trigger(handle).waitFor();
    await page.waitForFunction(h=>!document.querySelector('[aria-label="Enlarge '+h.toUpperCase()+' profile picture"]').disabled,handle);
    const rect=await trigger(handle).boundingBox();assert.ok(rect.width>=44&&rect.height>=44);
    const prior=page.url(),scroll=await page.evaluate(()=>scrollY);
    await trigger(handle).tap();
    const dialog=page.getByRole("dialog",{name:handle.toUpperCase()+" profile picture",exact:true});
    await dialog.waitFor();
    await dialog.locator("img").waitFor();
    await page.waitForFunction(()=>document.querySelector("dialog[open] img")?.naturalWidth===512);
    const thumbnail=await trigger(handle).boundingBox(), large=await dialog.locator("img").boundingBox();
    assert.ok(large.width>thumbnail.width*2);
    assert.ok((await dialog.locator("img").getAttribute("src")).startsWith("blob:"));
    await dialog.getByRole("button",{name:"Close photo"}).tap();
    await dialog.waitFor({state:"hidden"});assert.equal(page.url(),prior);
    assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")),"Enlarge "+handle.toUpperCase()+" profile picture");
    assert.equal(await page.evaluate(()=>scrollY),scroll);
  }
  for(const handle of ["author","approved","viewer"])await open(handle);
  await page.goto(base+"/u/author");
  await page.getByRole("heading",{name:"AUTHOR",exact:true}).first().waitFor();
  assert.equal(await page.getByRole("link",{name:"Edit profile",exact:true}).count(),0,"another member must not get an edit control");
  for(const handle of ["private","empty","broken","blocked","suspended"]){
    const response=await context.request.get(base+"/api/users/"+handle);
    await page.goto(base+"/u/"+handle);
    if(["blocked","suspended"].includes(handle)){
      assert.equal(response.status(),404);await page.getByText("Account not found.",{exact:false}).waitFor();
    }else{
      await page.getByRole("heading",{name:handle.toUpperCase(),exact:true}).first().waitFor();
      if(handle==="broken")await page.waitForFunction(()=>!document.querySelector(".profile-avatar-trigger"));
      else if(handle==="private")await page.getByText("This account is visible to approved followers only.").waitFor();
    }
    assert.equal(await trigger(handle).count(),0);
  }
  // Four-photo viewer shares a single dialog and only fetches the selected
  // authorized image. All content is synthetic local fixture data.
  const galleryDialog=()=>page.getByRole("dialog",{name:"Post photo gallery",exact:true});
  const galleryButton=(index,total=4,quoted=false)=>page.getByRole("button",{name:`Enlarge ${quoted?"quoted ":""}photo ${index} of ${total}`,exact:true});
  const fetched=()=>mediaRequests.filter(r=>r.kind==="fetch");
  async function slide(dialog,index,total,id){
    await dialog.getByText(`Photo ${index} of ${total}`,{exact:true}).waitFor();
    await dialog.locator("img").waitFor();
    await page.waitForFunction(()=>document.querySelector("dialog[open] img")?.naturalWidth===512);
    assert.ok((await dialog.locator("img").getAttribute("src")).startsWith("blob:"));
    assert.equal(fetched().at(-1).id,id);
  }
  async function swipe(dialog,delta){
    const rect=await dialog.locator(".gallery-photo-stage").boundingBox(),cdp=await context.newCDPSession(page);
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+delta/2,y}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+delta,y}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await cdp.detach();
  }
  const four=galleryMedia.four;
  await page.goto(base+"/p/"+galleryPosts.four);
  const middle=galleryButton(2);await middle.waitFor();await middle.scrollIntoViewIfNeeded();
  const beforeScroll=await page.evaluate(()=>scrollY),beforeFetch=fetched().length;
  await middle.tap();const gallery=galleryDialog();await gallery.waitFor();
  await slide(gallery,2,4,four[1]);assert.equal(fetched().length,beforeFetch+1,"no adjacent photo prefetch");
  await swipe(gallery,-100);await slide(gallery,3,4,four[2]);
  await swipe(gallery,100);await slide(gallery,2,4,four[1]);
  await gallery.getByRole("button",{name:"Previous photo"}).tap();await slide(gallery,1,4,four[0]);
  assert.ok(await gallery.getByRole("button",{name:"Previous photo"}).isDisabled());
  await page.keyboard.press("ArrowRight");await slide(gallery,2,4,four[1]);
  await page.keyboard.press("ArrowRight");await slide(gallery,3,4,four[2]);
  failMedia=four[3];await gallery.getByRole("button",{name:"Next photo"}).tap();
  await gallery.getByText("Photo 4 of 4",{exact:true}).waitFor();
  await gallery.getByText("This photo couldn’t be loaded.",{exact:true}).waitFor();
  assert.equal(await gallery.locator("img").count(),0);assert.ok(await gallery.getByRole("button",{name:"Next photo"}).isDisabled());
  await gallery.getByRole("button",{name:"Previous photo"}).tap();await slide(gallery,3,4,four[2]);failMedia=null;
  await page.keyboard.press("Escape");await gallery.waitFor({state:"hidden"});
  await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>scrollY),beforeScroll);
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")),"Enlarge photo 2 of 4");
  // Close while a selected image request is in flight; no stale blob appears.
  delayMedia=four[1];const delayedCount=fetched().length;await middle.tap();await gallery.waitFor();
  for(let i=0;i<30&&fetched().length===delayedCount;i++)await delay(20);
  await gallery.getByRole("button",{name:"Close photo gallery"}).tap();
  await gallery.waitFor({state:"hidden"});await delay(600);assert.equal(await gallery.locator("img").count(),0);delayMedia=null;
  // Quote uses the same ordered gallery, distinct from profile/single viewer.
  await page.goto(base+"/p/"+galleryPosts.quote);await galleryButton(3,4,true).tap();
  const quoted=page.getByRole("dialog",{name:"Quoted post photo gallery"});await quoted.waitFor();
  await slide(quoted,3,4,four[2]);await quoted.getByRole("button",{name:"Next photo"}).tap();await slide(quoted,4,4,four[3]);await quoted.getByRole("button",{name:"Close photo gallery"}).tap();
  await page.goto(base+"/p/"+galleryPosts.single);await page.getByRole("button",{name:"Enlarge photo",exact:true}).tap();
  const one=page.getByRole("dialog",{name:"Post photo",exact:true});await one.waitFor();await one.locator("img").waitFor();
  assert.equal(await one.getByRole("button",{name:"Next photo"}).count(),0);await one.getByRole("button",{name:"Close photo"}).tap();
  // Review-filtered galleries only contain IDs the server actually authorizes.
  const partialRequests=mediaRequests.length,partial=galleryMedia.partial;
  await page.goto(base+"/p/"+galleryPosts.partial);await galleryButton(2,2).waitFor();
  assert.equal(await page.locator(".photo-grid .post-photo-trigger").count(),2);
  await galleryButton(2,2).tap();await slide(galleryDialog(),2,2,partial[2]);await galleryDialog().getByRole("button",{name:"Previous photo"}).tap();await slide(galleryDialog(),1,2,partial[0]);await galleryDialog().getByRole("button",{name:"Close photo gallery"}).tap();
  assert.ok(!mediaRequests.slice(partialRequests).some(r=>[partial[1],partial[3]].includes(r.id)),"never request held-other images");
  for(const kind of ["hidden","removed","blocked","private"]){
    const n=mediaRequests.length;await page.goto(base+"/p/"+galleryPosts[kind]);await page.waitForTimeout(250);
    assert.equal(await page.locator(".post-photo-gallery-viewer").count(),0);
    assert.ok(!mediaRequests.slice(n).some(r=>galleryMedia[kind].includes(r.id)),"no unauthorized gallery media "+kind);
  }
  // Recheck permission for each selected slide: an authorized thumbnail can
  // become inaccessible after another member is blocked.
  await page.goto(base+"/p/"+galleryPosts.revocation);await galleryButton(1,2).tap();await slide(galleryDialog(),1,2,galleryMedia.revocation[0]);
  const galleryCsrf=(await context.cookies(base)).find(c=>c.name==="nl_csrf")?.value;assert.ok(galleryCsrf);
  const revoke=await context.request.post(base+"/api/users/approved/relate",{headers:{origin:base,"x-csrf-token":decodeURIComponent(galleryCsrf)},data:{action:"block"}});assert.equal(revoke.status(),200);
  await galleryDialog().getByRole("button",{name:"Next photo"}).tap();await galleryDialog().getByText("This photo couldn’t be loaded.",{exact:true}).waitFor();assert.equal(await galleryDialog().locator("img").count(),0);await galleryDialog().getByRole("button",{name:"Close photo gallery"}).tap();
  console.log("PASS: ordered multi-photo gallery, swipe/keyboard/buttons, focus/scroll, quote/single, no prefetch, failure/cancel, review and revoked access.");
  // Revoke access while the previously authorized thumbnail is visible.
  await page.goto(base+"/u/author");await trigger("author").waitFor();
  await page.waitForFunction(()=>!document.querySelector(".profile-avatar-trigger").disabled);
  const cookies=await context.cookies(base),csrf=cookies.find(c=>c.name==="nl_csrf")?.value;assert.ok(csrf);
  const block=await context.request.post(base+"/api/users/author/relate",{headers:{origin:base,"x-csrf-token":decodeURIComponent(csrf)},data:{action:"block"}});
  assert.equal(block.status(),200);
  await trigger("author").tap();
  const denied=page.getByRole("dialog",{name:"AUTHOR profile picture"});
  await denied.getByRole("status").filter({hasText:"This photo couldn’t be loaded."}).waitFor();
  assert.equal(await denied.locator("img").count(),0);
  await denied.getByRole("button",{name:"Close photo"}).tap();
  // Own profile gives direct access to the focused editor. The fixture keeps non-default
  // privacy controls to ensure edits never undo them.
  const privacySettings={visibility:"approved",hideFollowLists:true,searchIndexable:false,
    mentionPolicy:"following",replyPolicy:"mentioned",dmPolicy:"off"};
  const headers={origin:base,"x-csrf-token":decodeURIComponent(csrf)};
  assert.equal((await context.request.patch(base+"/api/me",{headers,data:privacySettings})).status(),200);
  const before=(await (await context.request.get(base+"/api/me")).json()).user;
  await page.goto(base+"/u/viewer");
  const edit=page.getByRole("link",{name:"Edit profile",exact:true});
  await edit.waitFor();
  const editSize=await edit.boundingBox();assert.ok(editSize.width>=44&&editSize.height>=44);
  await edit.tap();
  const editor=page.getByRole("form",{name:"Edit your profile"});
  await editor.waitFor();
  assert.equal(new URL(page.url()).pathname,"/profile/edit");
  assert.equal(await editor.getByLabel("Display name").inputValue(),"VIEWER");
  assert.equal(await editor.getByLabel("Bio").inputValue(),before.bio);
  assert.equal(await editor.getByLabel(/Location, optional/).inputValue(),"Ontario, Canada");
  assert.equal(await page.getByRole("heading",{name:"Privacy & Security Center"}).count(),0);
  await editor.getByLabel("Display name").fill("Viewer Updated");
  await editor.getByLabel("Bio").fill("My synthetic fixture bio");
  await editor.getByLabel(/Location, optional/).fill("Belleville, ON");
  await editor.locator('input[type="file"]').setInputFiles({
    name:"new-picture.png",mimeType:"image/png",
    buffer:await sharp({create:{width:768,height:600,channels:3,background:{r:10,g:150,b:100}}}).png().toBuffer()
  });
  await editor.getByText("Preview of the photo you selected.",{exact:false}).waitFor();
  await editor.getByRole("button",{name:"Save profile"}).tap();
  await page.waitForURL("**/u/viewer");
  await page.getByRole("heading",{name:"Viewer Updated",exact:true}).first().waitFor();
  await page.getByText("My synthetic fixture bio",{exact:true}).waitFor();
  const after=(await (await context.request.get(base+"/api/me")).json()).user;
  assert.equal(after.displayName,"Viewer Updated");assert.equal(after.bio,"My synthetic fixture bio");
  assert.equal(after.province,"Belleville, ON");assert.ok(after.avatarId&&after.avatarId!==before.avatarId);
  for(const [field,value] of Object.entries(privacySettings))assert.equal(after[field],value,"profile edit must preserve "+field);
  // Cancel an uncommitted removal and bio edit; then exercise deliberate removal.
  await edit.tap();await editor.waitFor();
  await editor.getByRole("button",{name:"Remove photo",exact:true}).tap();
  await editor.getByText("Your photo will be removed when you save.").waitFor();
  await editor.getByLabel("Bio").fill("Discard this draft");
  await editor.getByRole("link",{name:"Cancel",exact:true}).tap();
  await page.waitForURL("**/u/viewer");
  let current=(await (await context.request.get(base+"/api/me")).json()).user;
  assert.equal(current.avatarId,after.avatarId);assert.equal(current.bio,after.bio);
  await edit.tap();await editor.waitFor();
  await editor.getByRole("button",{name:"Remove photo",exact:true}).tap();
  await editor.getByRole("button",{name:"Save profile",exact:true}).tap();
  await page.waitForURL("**/u/viewer");
  current=(await (await context.request.get(base+"/api/me")).json()).user;
  assert.equal(current.avatarId,null);
  for(const [field,value] of Object.entries(privacySettings))assert.equal(current[field],value);
  // The existing settings photo uploader remains accessible, and a guest cannot use the edit route.
  await page.goto(base+"/settings");await page.getByRole("heading",{name:"Profile picture",exact:true}).waitFor();
  assert.equal(await page.getByText("Choose a profile picture",{exact:true}).count(),1);
  const guest=await browser.newContext({viewport:{width:390,height:844}});
  await guest.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const guestPage=await guest.newPage();await guestPage.goto(base+"/profile/edit");
  await guestPage.getByRole("heading",{name:"Sign in",exact:true}).waitFor();
  assert.equal(await guestPage.getByRole("form",{name:"Edit your profile"}).count(),0);
  await guest.close();
  console.log("PASS: Own-profile edit button, mobile form, selected photo and profile details, privacy preservation, cancelled draft, removal, legacy photo settings and guest gate.");
  await context.close();
  console.log("PASS: Mobile profile tap enlarges original processed image; close restores profile/scroll/focus; approved and self permitted; placeholders, broken, private, blocked and suspended accounts cannot enlarge; stale authorization denied.");
}catch(error){console.error(log.slice(-6000));throw error;}
finally{if(browser)await browser.close();app.kill("SIGTERM");await new Promise(done=>{if(app.exitCode!==null)done();else app.once("exit",done);});await rm(dir,{recursive:true,force:true});}
