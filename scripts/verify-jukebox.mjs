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
import { appleMusicEmbedURL } from "../src/lib/apple-music-embed.ts";
import { JukeboxPresence,JUKEBOX_PRESENCE_TTL,validPresenceInput } from "../src/lib/jukebox-presence.ts";
let presenceClock=10_000;
const counts=new JukeboxPresence(()=>presenceClock,2,2);
assert.equal(counts.update("a","tab1",1,"heartbeat"),1);
assert.equal(counts.update("a","tab2",1,"heartbeat"),1,"account deduplicated");
assert.equal(counts.update("b","tab1",1,"heartbeat"),2);
assert.equal(counts.update("c","tab1",1,"heartbeat"),2,"bounded accounts");
assert.equal(counts.update("a","tab3",1,"heartbeat"),2,"bounded tabs");
assert.equal(counts.update("a","tab1",2,"leave"),2,"one tab leaves, other remains");
assert.equal(counts.update("a","tab2",2,"leave"),1);
assert.equal(counts.update("a","tab1",1,"heartbeat"),1,"delayed heartbeat cannot resurrect");
presenceClock+=JUKEBOX_PRESENCE_TTL;assert.equal(counts.count(),0);
assert.equal(counts.update("c","tab1",1,"heartbeat"),1,"expired slots reusable");
assert.equal(validPresenceInput({tabId:randomUUID(),sequence:1,action:"heartbeat"}),true);
for(const bad of [{tabId:"bad",sequence:1,action:"heartbeat"},{tabId:randomUUID(),sequence:-1,action:"leave"},{tabId:randomUUID(),sequence:1,action:"listening"},{tabId:randomUUID(),sequence:1,action:"heartbeat",name:"unsafe"}])assert.equal(validPresenceInput(bad),false);
const appleSong="https://music.apple.com/ca/song/synthetic-song/1234567890";
const appleAlbumTrack="https://music.apple.com/ca/album/synthetic-album/1234567891?i=1234567892";
const appleSongFrame="https://embed.music.apple.com/ca/song/synthetic-song/1234567890";
const appleAlbumFrame="https://embed.music.apple.com/ca/album/synthetic-album/1234567891?i=1234567892";
assert.equal(appleMusicEmbedURL(appleSong),appleSongFrame);assert.equal(appleMusicEmbedURL(appleAlbumTrack),appleAlbumFrame);
for(const invalid of ["https://music.apple.com.evil.invalid/ca/song/synthetic-song/1234567890","https://user@music.apple.com/ca/song/synthetic-song/1234567890","https://music.apple.com/ca/song/synthetic-song/1234567890?token=private","https://music.apple.com/ca/album/synthetic-album/1234567891","https://music.apple.com/ca/album/synthetic-album/1234567891?i=1234567892&i=1234567893","https://music.apple.com/ca/playlist/synthetic/1234567890","https://music.apple.com/ca/song/%2fescape/1234567890","https://music.apple.com/ca/song/%252fescape/1234567890","https://open.spotify.com/track/1234567890123456789012","https://music.apple.com/ca/song/synthetic-song/1234567890#private"])assert.equal(appleMusicEmbedURL(invalid),null,invalid);

const dir = await mkdtemp(join(tmpdir(), "giver-follower-alerts-"));
const db = new PGlite(join(dir, "db"));
const ids = {}, tokens = {};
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
  const p=ids.legacyTrack=randomUUID();
  await db.query("insert into posts(id,author_id,body,cabin_id) values($1,$2,'Old turn','music')",[p,ids.legacyactor]);
  await db.query("insert into jukebox_tracks(post_id,member_id,title,artist,link,track_key,name_key,provider,starts_at,ends_at) values($1,$2,'Old tune https://www.facebook.com/share/r/LegacyJukeboxToken123/','Fixture band https://youtu.be/aaaaaaaaaaa?si=LegacyArtistTrack123','https://www.youtube.com/watch?v=aaaaaaaaaaa&si=LegacyLinkTrack123','youtube:aaaaaaaaaaa','fixture band|old tune','YouTube',now()-interval '6 minutes',now()-interval '1 minute')",[p,ids.legacyactor]);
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
  const inbox=who=>req(who,"/api/jukebox");
  const join=who=>req(who,"/api/cabins/music","POST");
  const queue=(who,title,artist,link,expected=201)=>req(who,"/api/jukebox","POST",{title,artist,link},expected);
  await req(null,"/api/jukebox","GET",undefined,401);
  await req("ineligibleactor","/api/jukebox","GET",undefined,403);
  await req(null,"/api/jukebox","POST",undefined,403);
  const tabA=randomUUID(),tabB=randomUUID(),tabC=randomUUID();
  const presence=(who,tabId,sequence,action,expected=200)=>req(who,"/api/jukebox/presence","POST",{tabId,sequence,action},expected);
  await presence(null,tabA,1,"heartbeat",403);
  await presence("ineligibleactor",tabA,1,"heartbeat",403);
  await presence("viewer","invalid",1,"heartbeat",400);
  const noPresenceCsrf=await fetch(base+"/api/jukebox/presence",{method:"POST",headers:{origin:base,cookie:"nl_session="+tokens.viewer+"; nl_csrf="+csrf,"content-type":"application/json"},body:JSON.stringify({tabId:tabA,sequence:1,action:"heartbeat"})});assert.equal(noPresenceCsrf.status,403);
  assert.deepEqual(await presence("viewer",tabA,1,"heartbeat"),{activeCount:1});
  assert.deepEqual(await presence("viewer",tabB,1,"heartbeat"),{activeCount:1});
  assert.deepEqual(await presence("publicactor",tabC,1,"heartbeat"),{activeCount:2});
  assert.deepEqual(await presence("viewer",tabA,2,"leave"),{activeCount:2});
  assert.deepEqual(await presence("viewer",tabB,2,"leave"),{activeCount:1});
  assert.deepEqual(await presence("viewer",tabA,1,"heartbeat"),{activeCount:1});
  assert.deepEqual(await presence("publicactor",tabC,2,"leave"),{activeCount:0});
  await queue("viewer","Song","Band","https://youtu.be/abcdefghijk",403);
  await join("legacyactor");
  await queue("legacyactor","Next tune","Band","https://youtu.be/abcdefghijk",409);
  for(const who of ["viewer","publicactor","privateactor","blockedactor"]) await join(who);
  await queue("viewer","Bad","Band","https://youtube.com.evil.invalid/watch?v=abcdefghijk",400);
  await queue("viewer","Bad","Band","https://user@www.youtube.com/watch?v=abcdefghijk",422);
  const legacy=(await inbox("viewer")).tracks.find(t=>t.post.id===ids.legacyTrack);
  assert.ok(legacy);assert.ok(legacy.title.includes("Link hidden to protect personal information"));assert.equal(legacy.artist,"Fixture band https://youtu.be/aaaaaaaaaaa");assert.equal(legacy.link,"https://www.youtube.com/watch?v=aaaaaaaaaaa");
  assert.ok(!JSON.stringify(legacy).includes("LegacyJukeboxToken123")&&!JSON.stringify(legacy).includes("LegacyArtistTrack123")&&!JSON.stringify(legacy).includes("LegacyLinkTrack123"));
  for(const [field,bad] of [["title","https://www.facebook.com/share/r/NewJukeboxToken123/"],["artist","https://www.instagram.com/share/reel/NewJukeboxToken123/"],["comment","https://vm.tiktok.com/NewJukeboxToken123/"],["link","https://youtu.be/abcdefghijk?access_token=NewJukeboxToken123"]]){
    const result=await req("viewer","/api/jukebox","POST",{title:"Safe title",artist:"Safe artist",link:"https://youtu.be/abcdefghijk",[field]:bad},422);
    assert.ok(!JSON.stringify(result).includes("NewJukeboxToken123"));
  }
  const a=(await queue("viewer","First tune","Fixture artist","https://youtu.be/abcdefghijk?si=tracking")).post;
  assert.equal(a.cabinId,"music");
  assert.ok(!a.body.includes("youtu"));
  await queue("publicactor","Different metadata","Other artist","https://www.youtube.com/watch?v=abcdefghijk",409);
  await queue("publicactor","FIRST TUNE","Fixture Artist","https://open.spotify.com/track/1234567890123456789012",409);
  await queue("viewer","Second turn","Band","https://youtu.be/zzzzzzzzzzz",409);
  const b=(await queue("publicactor","Second tune","Fixture band","https://open.spotify.com/track/1234567890123456789012")).post;
  const c=(await req("legacyactor","/api/jukebox","POST",{title:"Third tune",artist:"Another band https://example.invalid/artist?utm_source=NewArtistTrack123",link:"https://artist.bandcamp.com/track/third-song",comment:"https://example.invalid/info?utm_medium=NewCommentTrack123"},201)).post;
  assert.ok(!c.body.includes("NewArtistTrack123")&&!c.body.includes("NewCommentTrack123"));
  const d=(await queue("privateactor","Private tune","Private artist","https://soundcloud.com/artist/private-track")).post;
  const e=(await queue("blockedactor","Blocked tune","Blocked artist","https://music.apple.com/ca/album/song/12345678?i=87654321")).post;
  await join("otheractor");await join("deniedactor");
  const appleOne=(await queue("otheractor","Synthetic Apple song","Synthetic artist",appleSong)).post;
  const appleTwo=(await queue("deniedactor","Synthetic Apple album track","Synthetic artist",appleAlbumTrack)).post;
  const existingReply=(await req("viewer","/api/posts","POST",{body:"Synthetic existing track discussion",replyToId:appleOne.id},201)).post;assert.equal(existingReply.cabinId,"music");
  let list=(await inbox("viewer")).tracks;
  const va=list.find(t=>t.post.id===a.id),vb=list.find(t=>t.post.id===b.id),vc=list.find(t=>t.post.id===c.id);
  assert.ok(va&&vb&&vc);assert.equal(vc.artist,"Another band https://example.invalid/artist");assert.ok(!JSON.stringify(vc).includes("NewArtistTrack123")&&!JSON.stringify(vc).includes("NewCommentTrack123"));
  assert.equal(va.link,"https://www.youtube.com/watch?v=abcdefghijk");
  assert.equal(Date.parse(va.endsAt)-Date.parse(va.startsAt),300000);
  assert.equal(Date.parse(vb.startsAt),Date.parse(va.endsAt));
  assert.equal(Date.parse(vc.startsAt),Date.parse(vb.endsAt));
  assert.ok(!list.some(t=>t.post.id===d.id||t.post.id===e.id));
  assert.ok((await inbox("privateactor")).tracks.some(t=>t.post.id===d.id));
  await req("publicactor","/api/posts/"+b.id,"DELETE");
  assert.ok(!(await inbox("viewer")).tracks.some(t=>t.post.id===b.id));
  const rejected=await fetch(base+"/api/jukebox",{method:"POST",headers:{origin:base,cookie:"nl_session="+tokens.viewer+"; nl_csrf="+csrf}});
  assert.equal(rejected.status,403);
  if(process.env.PLAYWRIGHT_DRIVER_PATH) {
    const {chromium}=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH,"package.json"))("playwright");
    browser=await chromium.launch({headless:true,args:["--no-sandbox"],executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await context.addCookies([{name:"nl_session",value:tokens.newactor,url:base},{name:"nl_csrf",value:csrf,url:base}]);
    const external=[];
    const providerHeaders=[];
    await context.route("**/*",async r=>{
      const u=new URL(r.request().url());if(u.origin===base)return r.continue();
      external.push(u.href);providerHeaders.push(await r.request().allHeaders());
      // Only synthetic HTML, never contact Apple's service or retrieve music.
      if(u.href===appleSongFrame||u.href===appleAlbumFrame)return r.fulfill({contentType:"text/html",body:`<!doctype html><html><body><p>Synthetic Apple Music player (no audio or media)</p><button type="button" id="start">Simulate personal play</button><output id="state">Synthetic idle</output><script>document.getElementById("start").onclick=()=>document.getElementById("state").textContent="Synthetic playing";</script></body></html>`});
      return r.abort();
    });
    const page=await context.newPage();await page.goto(base+"/cabins");
    await page.getByRole("link",{name:/The Jukebox/}).click();
    await page.getByText("Approximately 1 active in Jukebox",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Join Music Cabin to add a song"}).click();
    await page.getByRole("textbox",{name:"Song title"}).fill("Mobile tune");
    await page.getByRole("textbox",{name:"Artist or band"}).fill("Mobile band");
    await page.getByRole("textbox",{name:"Official music link"}).fill("https://soundcloud.com/mobile-band/mobile-tune");
    await page.getByRole("button",{name:"Add to queue"}).click();
    await page.getByText("Song queued!",{exact:true}).waitFor();
    await page.getByRole("heading",{name:"Mobile tune",exact:true}).waitFor();
    assert.equal(external.length,0,"No third party playback/requests when browsing");
    assert.equal(await page.locator('iframe[title="Apple Music embedded player"]').count(),0);
    const songCard=page.getByRole("heading",{name:"Synthetic Apple song",exact:true}).locator("..");
    const albumCard=page.getByRole("heading",{name:"Synthetic Apple album track",exact:true}).locator("..");
    const hide=()=>page.evaluate(()=>{Object.defineProperty(document,"hidden",{configurable:true,get:()=>true});document.dispatchEvent(new Event("visibilitychange"));});
    const show=()=>page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event("visibilitychange"));});
    // Even a synthetic attempted click while hidden must not start a player.
    await hide();await songCard.getByRole("button",{name:"Load Apple Music player"}).dispatchEvent("click");
    await page.waitForTimeout(200);assert.equal(await page.locator('iframe[title="Apple Music embedded player"]').count(),0);assert.equal(external.length,0);
    await show();
    await songCard.getByRole("button",{name:"Load Apple Music player"}).click();
    await page.frameLocator('iframe[title="Apple Music embedded player"]').getByText("Synthetic Apple Music player (no audio or media)").waitFor();
    let iframe=page.locator('iframe[title="Apple Music embedded player"]');
    const workspace=page.getByRole("region",{name:"Jukebox discussion and queue"});
    await workspace.getByText("Approximately 1 active in Jukebox",{exact:true}).waitFor();
    const discussion=page.getByRole("region",{name:"Track discussion"});
    assert.equal(await iframe.count(),1);assert.equal(await iframe.getAttribute("src"),appleSongFrame);
    assert.equal(await iframe.getAttribute("allow"),"encrypted-media; autoplay 'none'");
    assert.equal(await iframe.getAttribute("referrerpolicy"),"no-referrer");
    assert.ok(!(await iframe.getAttribute("sandbox")).includes("allow-top-navigation")&&!(await iframe.getAttribute("sandbox")).includes("allow-popups"));
    assert.equal(external.length,1);assert.equal(providerHeaders[0].referer,undefined);assert.ok(!providerHeaders[0].cookie?.includes("nl_session"));
    await discussion.getByText("Synthetic existing track discussion",{exact:true}).waitFor();
    assert.ok(await page.getByRole("link",{name:"Listen on Apple Music",exact:true}).first().isVisible());
    const originalFrame=await iframe.elementHandle(),originalRect=await iframe.boundingBox();
    await workspace.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await page.waitForTimeout(300);
    assert.ok(await workspace.evaluate(el=>el.scrollTop>0),"discussion/queue independently scrolls");
    assert.equal(await iframe.count(),1);assert.equal(external.length,1);
    assert.ok(Math.abs((await iframe.boundingBox()).y-originalRect.y)<3,"player remains pinned while scrolling");
    assert.equal(await page.evaluate(el=>el===document.querySelector('iframe[title="Apple Music embedded player"]'),originalFrame),true,"same iframe, no music restart");
    await workspace.evaluate(el=>{el.scrollTop=0;});
    // Simulate keyboard-sized visual viewport. Controls and a separate reply
    // scroll region remain in view; the existing iframe is not reloaded.
    await page.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,get:()=>440});vv.dispatchEvent(new Event("resize"));});
    await page.waitForTimeout(300);
    const compactRect=await iframe.boundingBox(),scrollRect=await workspace.boundingBox();
    assert.ok(compactRect.y>=0&&compactRect.y+compactRect.height<=440&&scrollRect.height>=55,"keyboard viewport retains player and discussion");
    assert.equal(await page.evaluate(el=>el===document.querySelector('iframe[title="Apple Music embedded player"]'),originalFrame),true);
    const composer=discussion.locator(".composer").first();
    await composer.getByRole("textbox",{name:"Write a reply"}).fill("Synthetic reply while music player stays visible");
    await composer.getByRole("button",{name:"Reply",exact:true}).click();
    await discussion.getByText("Synthetic reply while music player stays visible",{exact:true}).waitFor();
    const thread=await req("newactor","/api/posts/"+appleOne.id);
    const postedReply=thread.replies.find(r=>r.body==="Synthetic reply while music player stays visible");
    assert.equal(postedReply.replyToId,appleOne.id);assert.equal(postedReply.cabinId,"music");
    assert.equal(await page.evaluate(el=>el===document.querySelector('iframe[title="Apple Music embedded player"]'),originalFrame),true);
    assert.equal(external.length,1,"reply sends no new provider request");
    await page.evaluate(()=>{const vv=window.visualViewport;delete vv.height;vv.dispatchEvent(new Event("resize"));});
    await page.getByRole("button",{name:"Close Apple Music player"}).click();
    await iframe.waitFor({state:"detached"});assert.equal(external.length,1);
    await albumCard.getByRole("button",{name:"Load Apple Music player"}).click();
    await page.frameLocator('iframe[title="Apple Music embedded player"]').getByText("Synthetic Apple Music player (no audio or media)").waitFor();
    assert.equal(await iframe.count(),1);assert.equal(await iframe.getAttribute("src"),appleAlbumFrame);
    assert.equal(external.length,2);
    const albumFrame=await iframe.elementHandle();
    const mock=page.frameLocator('iframe[title="Apple Music embedded player"]');
    await mock.getByRole("button",{name:"Simulate personal play",exact:true}).click();
    await mock.getByText("Synthetic playing",{exact:true}).waitFor();
    // Exercise an actual second browser tab. Headless engines can differ in
    // whether they emit hidden, so also deterministically exercise visibility
    // events and a temporarily collapsed background visual viewport.
    const otherTab=await context.newPage();await otherTab.goto(base+"/cabins");await otherTab.bringToFront();
    await hide();await page.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,get:()=>100});vv.dispatchEvent(new Event("resize"));});
    await page.waitForTimeout(1700);
    assert.equal(await page.evaluate(el=>el===document.querySelector('iframe[title="Apple Music embedded player"]'),albumFrame),true,"hidden tab retains the same selected iframe and ignores transient small bounds");
    await mock.getByText("Synthetic playing",{exact:true}).waitFor();assert.equal(external.length,2,"no provider restart on background");
    await page.getByRole("button",{name:"Reload Apple Music player"}).dispatchEvent("click");
    await songCard.getByRole("button",{name:"Load Apple Music player"}).dispatchEvent("click");
    await page.waitForTimeout(200);assert.equal(await iframe.getAttribute("src"),appleAlbumFrame);assert.equal(external.length,2,"no hidden retry or selection");
    await page.evaluate(()=>{const vv=window.visualViewport;delete vv.height;vv.dispatchEvent(new Event("resize"));});
    await otherTab.close();await page.bringToFront();await show();
    await page.waitForTimeout(1600);
    assert.equal(await page.evaluate(el=>el===document.querySelector('iframe[title="Apple Music embedded player"]'),albumFrame),true,"returning preserves exact iframe");
    await mock.getByText("Synthetic playing",{exact:true}).waitFor();assert.equal(external.length,2,"returning does not reload or restart");
    // A user-selected replacement in the foreground still ends the old embed.
    await songCard.getByRole("button",{name:"Load Apple Music player"}).click();await mock.getByText("Synthetic idle",{exact:true}).waitFor();
    assert.equal(await iframe.getAttribute("src"),appleSongFrame);assert.equal(external.length,3);
    assert.equal(await page.evaluate(el=>!el.isConnected,albumFrame),true);
    await albumCard.getByRole("button",{name:"Load Apple Music player"}).click();await mock.getByText("Synthetic idle",{exact:true}).waitFor();
    assert.equal(await iframe.getAttribute("src"),appleAlbumFrame);assert.equal(external.length,4);
    // Actual visible tiny layout still fails safe; background-only exception
    // does not turn the player into an invisible page element.
    await page.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,get:()=>180});vv.dispatchEvent(new Event("resize"));});
    await iframe.waitFor({state:"detached"});assert.equal(external.length,4);
    await page.evaluate(()=>{const vv=window.visualViewport;delete vv.height;vv.dispatchEvent(new Event("resize"));});
    assert.equal(await iframe.count(),0,"no auto reload when foreground viewport grows");
    await albumCard.getByRole("button",{name:"Load Apple Music player"}).click();await mock.getByText("Synthetic idle",{exact:true}).waitFor();
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide")));
    await iframe.waitFor({state:"detached"});assert.equal(external.length,5,"actual pagehide/navigation still closes");
    await albumCard.getByRole("button",{name:"Load Apple Music player"}).click();
    await mock.getByText("Synthetic idle",{exact:true}).waitFor();
    await workspace.getByRole("link",{name:"Music Cabin",exact:true}).click();
    await page.waitForURL("**/cabins/music");await iframe.waitFor({state:"detached"});
    await page.getByText(/active in Jukebox/).waitFor({state:"detached"});
    assert.equal(external.length,6,"route leave ends playback");
    await page.goto(base+"/jukebox");await page.getByRole("heading",{name:"Featured now"}).waitFor();assert.equal(await iframe.count(),0);
    await songCard.getByRole("button",{name:"Load Apple Music player"}).click();
    await page.frameLocator('iframe[title="Apple Music embedded player"]').getByText("Synthetic Apple Music player (no audio or media)").waitFor();
    await hide();
    await req("otheractor","/api/posts/"+appleOne.id,"DELETE");
    // While selected but hidden, the existing periodic queue check still
    // detects track removal; only same-origin metadata is polled.
    await iframe.waitFor({state:"detached",timeout:40000});assert.equal(external.length,7,"removed track closes during background without another provider request");
    await show();assert.equal(await iframe.count(),0);
    assert.ok((await inbox("newactor")).tracks.some(t=>t.title==="Mobile tune"));
    await albumCard.getByRole("button",{name:"Load Apple Music player"}).click();
    await mock.getByText("Synthetic idle",{exact:true}).waitFor();
    assert.equal(external.length,8);await hide();
    await req("newactor","/api/auth/logout","POST");
    await iframe.waitFor({state:"detached",timeout:40000});assert.equal(external.length,8,"revoked session closes selected background player without loading another provider");
    await req("newactor","/api/jukebox","GET",undefined,401);
    await show();assert.equal(await iframe.count(),0);
    assert.ok(providerHeaders.every(h=>!h.referer&&!h.cookie?.includes("nl_session")),"no Giv’er referrer or session sent to any synthetic provider iframe");
    assert.ok(external.every(url=>url===appleSongFrame||url===appleAlbumFrame),"only explicitly selected official embed URLs requested");
    await context.close();
  }
  console.log("Jukebox: authenticated private-safe queue, canonical external links, fair turns, duplicate cooldown, withdrawal, mobile interaction, retained synthetic player on tab switch, no hidden starts/reloads, foreground/route/track/session teardown and no real provider calls passed.");
} catch(error) {
  console.error(log.split("\n").slice(-30).join("\n"));
  throw error;
} finally {
  if(browser) await browser.close();
  app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),delay(2000)]);
  if(app.exitCode===null) app.kill("SIGKILL");
  await rm(dir,{recursive:true,force:true});
}
