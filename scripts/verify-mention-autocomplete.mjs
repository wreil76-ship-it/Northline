// Disposable local fixture, real mobile composer and authenticated endpoints.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { activeMention, explicitMentions, completeMention } from "../src/lib/mention-text.ts";

assert.deepEqual(explicitMentions("Hi @targetpublic @TARGETPUBLIC and @targetfollows; no name@targetprivate or https://example.com/?u=@targethidden"), ["targetpublic", "targetfollows"]);
assert.equal(activeMention("name@target", 11, 11), null);
assert.equal(activeMention("https://example.com/?q=@tar", 27, 27), null);
assert.equal(activeMention("Hi @target", 4, 6), null);
assert.deepEqual(completeMention("Hi @tarxyz there", activeMention("Hi @tarxyz there", 7, 7), "targetpublic"),
  {body: "Hi @targetpublic there", cursor: 16});
assert.equal(completeMention("Hi @tar", activeMention("Hi @tar", 7, 7), "../other"), null);

const browserRequire = createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH ?? ".", "package.json"));
const { chromium } = browserRequire("playwright");
const dir = await mkdtemp(join(tmpdir(), "giver-mentions-"));
const db = new PGlite(join(dir, "db"));
const ids = {}, tokens = {};
let rootID;
try {
  await db.exec("create table schema_migrations (name text primary key)");
  for (const name of (await readdir("migrations")).filter(n => n.endsWith(".sql")).sort()) {
    await db.exec(await readFile(join("migrations",name),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)", [name]);
  }
  const members = ["viewer","targetpublic","targetprivate","targetapproved","targetoff","targetfollowing","targetfollows","targetblocked","targetreverse","targetmuted","targetmuting","targethidden","targetsuspended","targetyoung"];
  for (const handle of members) {
    ids[handle] = randomUUID();
    tokens[handle] = randomBytes(32).toString("base64url");
    await db.query("insert into users(id,handle,display_name,email,password_hash,created_at) values ($1,$2,$3,$4,'isolated-test-only',now()-interval '48 hours')",
      [ids[handle], handle, handle.toUpperCase(), handle+"@fixture.invalid"]);
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)", [ids[handle],createHash("sha256").update(tokens[handle]).digest("hex")]);
  }
  await db.query("update users set visibility='approved' where handle in ('targetprivate','targetapproved')");
  await db.query("update users set mention_policy='mentioned' where handle='targetoff'");
  await db.query("update users set mention_policy='following' where handle in ('targetfollowing','targetfollows')");
  await db.query("update users set search_indexable=false where handle='targethidden'");
  await db.query("update users set suspended=true where handle='targetsuspended'");
  await db.query("update users set age_band='ineligible', age_declared_at=now() where handle='targetyoung'");
  await db.query("insert into follows(follower_id,followee_id,status) values ($1,$2,'accepted'),($3,$1,'accepted')",
    [ids.viewer,ids.targetapproved,ids.targetfollows]);
  await db.query("insert into blocks(blocker_id,blocked_id) values($1,$2),($3,$1)",
    [ids.viewer,ids.targetblocked,ids.targetreverse]);
  await db.query("insert into mutes(muter_id,muted_id) values($1,$2),($3,$1)",
    [ids.viewer,ids.targetmuted,ids.targetmuting]);
  rootID = randomUUID();
  await db.query("insert into posts(id,author_id,body) values($1,$2,'Mention test original post')",[rootID,ids.targetpublic]);
} finally { await db.close(); }

const socket = createServer();
await new Promise(done => socket.listen(0,"127.0.0.1",done));
const port = socket.address().port; await new Promise(done => socket.close(done));
const base = "http://127.0.0.1:" + port;
const env = {...process.env, DATA_DIR:dir, PORT:String(port), NEXT_TELEMETRY_DISABLED:"1",
  GIVER_APNS_ENABLED:"0", PASSWORD_EMAIL_RECOVERY_ENABLED:"0", GIVER_ADULT_ELIGIBILITY:"0"};
for (const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY","GIPHY_IOS_PICKER_KEY","GIPHY_IOS_FEED_KEY"]) delete env[key];
const app = spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"], { env, stdio:["ignore","pipe","pipe"] });
let log = ""; app.stdout.on("data", x => log += x); app.stderr.on("data", x => log += x);
let browser;
try {
  for (let n=0;n<100;n++) {
    try { if ((await fetch(base + "/api/health")).ok) break; } catch {}
    await new Promise(done => setTimeout(done, 200));
  }
  assert.ok((await fetch(base + "/api/health")).ok);
  assert.equal((await fetch(base + "/api/mentions?q=tar")).status,401);
  async function api(handle,path) {
    const response = await fetch(base+path,{headers:{cookie:"nl_session="+tokens[handle]}});
    assert.equal(response.status,200,await response.clone().text());
    return response.json();
  }
  const lookup = await api("viewer","/api/mentions?q=TAR");
  assert.deepEqual(lookup.people.map(p=>p.handle).sort(),["targetapproved","targetfollows","targetpublic"]);
  assert(lookup.people.every(p => Object.keys(p).sort().join(",")==="displayName,handle"));
  assert.deepEqual((await api("viewer","/api/mentions?q=%25")).people,[]);
  assert.deepEqual((await api("viewer","/api/mentions?q=tar%20")).people,[]);
  browser = await chromium.launch({headless:true,args:["--no-sandbox"],
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {})});
  const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await context.addCookies([{name:"nl_session",value:tokens.viewer,url:base}]);
  await context.route("**/*",route=>new URL(route.request().url()).origin===base ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(base);
  const composer = page.getByRole("textbox",{name:"Write a post",exact:true});
  await composer.waitFor();
  // Actual mobile tap in the main composer, then persist via real API.
  await composer.fill("Hi @tar");
  const result = page.getByRole("option",{name:/@targetpublic/});
  await result.waitFor({timeout:15000});
  await result.tap();
  assert.equal(await composer.inputValue(),"Hi @targetpublic ");
  assert.equal(await page.getByRole("listbox",{name:"Tag a member"}).count(),0);
  const published = page.waitForResponse(r => r.url()===base+"/api/posts" && r.request().method()==="POST");
  await page.getByRole("button",{name:"Full Send",exact:true}).click();
  const created = await published; assert.equal(created.status(),201,await created.text());
  const postId = (await created.json()).post.id;
  const createdCard = page.locator("article.post").filter({hasText:"Hi @targetpublic"});
  await createdCard.waitFor();
  const link = createdCard.getByRole("link",{name:"@targetpublic",exact:true});
  assert.equal(await link.getAttribute("href"),"/u/targetpublic");
  const notifications = await api("targetpublic","/api/notifications");
  assert.equal(notifications.items.filter(n=>n.kind==="mention"&&n.postId===postId).length,1);

  const original = page.locator("article.post").filter({hasText:"Mention test original post"});
  await original.getByRole("button",{name:/^Reply \d+$/}).click();
  const reply = page.getByRole("textbox",{name:"Write a reply",exact:true});
  await reply.fill("Reply to @targetf");
  await page.getByRole("option",{name:/@targetfollows/}).waitFor();
  await reply.press("Enter");
  assert.equal(await reply.inputValue(),"Reply to @targetfollows ");
  const replyResponse = page.waitForResponse(r => r.url()===base+"/api/posts" && r.request().method()==="POST");
  await page.getByRole("region",{name:"Reply to @targetpublic",exact:true}).getByRole("button",{name:"Reply",exact:true}).click();
  const postedReply = await replyResponse; assert.equal(postedReply.status(),201);
  assert.equal((await postedReply.json()).post.replyToId,rootID);

  await original.getByRole("button",{name:"Quote",exact:true}).click();
  const quote = page.getByRole("textbox",{name:"Write a quote",exact:true});
  await quote.fill("Quote for @targetapp");
  await page.getByRole("option",{name:/@targetapproved/}).tap();
  assert.equal(await quote.inputValue(),"Quote for @targetapproved ");
  await quote.press("End");
  await page.keyboard.insertText("👍🏽 🇨🇦 👨‍👩‍👧‍👦");
  assert.equal(await quote.inputValue(),"Quote for @targetapproved 👍🏽 🇨🇦 👨‍👩‍👧‍👦");
  const quoteResponse = page.waitForResponse(r => r.url()===base+"/api/posts" && r.request().method()==="POST");
  await page.getByRole("button",{name:"Post quote",exact:true}).click();
  const quoted = await quoteResponse;
  assert.equal(quoted.status(),201);
  const postedQuote = (await quoted.json()).post;
  assert.equal(postedQuote.body, "Quote for @targetapproved 👍🏽 🇨🇦 👨‍👩‍👧‍👦");
  assert.equal(postedQuote.quoteOfId, rootID);
  await page.getByText("Quote for @targetapproved 👍🏽 🇨🇦 👨‍👩‍👧‍👦",{exact:false}).first().waitFor();
  assert.equal((await api("targetapproved","/api/notifications")).items.filter(n=>n.kind==="mention").length,1);

  await composer.fill("No tag email@targetpublic and https://example.com/?q=@targetpublic");
  await page.waitForTimeout(350);
  assert.equal(await page.getByRole("listbox",{name:"Tag a member"}).count(),0);
  const blocked = await page.evaluate(async () => {
    const csrf = document.cookie.split("; ").find(p=>p.startsWith("nl_csrf="))?.split("=")[1];
    const r = await fetch("/api/posts",{method:"POST",headers:{"content-type":"application/json","x-csrf-token":decodeURIComponent(csrf??"")},body:JSON.stringify({body:"Manual @targetblocked",replyControl:"everyone"})});
    return r.status;
  });
  assert.equal(blocked,403);
  console.log("Mention autocomplete passed: mobile post/reply/quote, caret and links, recipient alerts, private/blocked/muted/age/mention policy filtering.");
} finally {
  await browser?.close();
  app.kill("SIGTERM");
  await new Promise(done=>app.once("close",done));
  await rm(dir,{recursive:true,force:true});
  if (log.includes("Error")) console.log(log.slice(-2000));
}
