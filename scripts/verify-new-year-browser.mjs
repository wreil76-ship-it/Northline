// Test the actual production Next.js website against an isolated synthetic database.
// No production credentials, member records, public posts or outbound requests.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { NEW_YEAR_START as START, NEW_YEAR_END as END } from "../src/lib/new-year.ts";

const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH ?? ".", "package.json"))("playwright");
const dir = await mkdtemp(join(tmpdir(), "giver-new-year-"));
const id = randomUUID(), author = randomUUID(), token = randomBytes(32).toString("base64url");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let app, browser, log = "";
const greeting = "[data-new-year-celebration]", sky = "[data-new-year-fireworks]";
async function exists(page, selector, expected) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if ((await page.locator(selector).count()) === expected) return;
    await pause(50);
  }
  assert.equal(await page.locator(selector).count(), expected, selector);
}

try {
  const db = new PGlite(join(dir, "db"));
  try {
    await db.exec("create table schema_migrations(name text primary key)");
    for (const file of (await readdir("migrations")).filter(x => x.endsWith(".sql")).sort()) {
      await db.exec(await readFile(join("migrations", file), "utf8"));
      await db.query("insert into schema_migrations(name) values($1)", [file]);
    }
    for (const [uid, handle, display] of [[id,"alexmaple","Alex Maple"],[author,"jamieforest","Jamie Forest"]]) {
      await db.query("insert into users(id,handle,display_name,email,password_hash,province,role,age_band,age_declared_at,created_at) values($1,$2,$3,$4,'fixture-only','Belleville, ON','user','adult',now(),now()-interval '48 hours')", [uid,handle,display,handle+"@fixture.invalid"]);
    }
    await db.query("insert into sessions(user_id,token_hash) values($1,$2)", [id,createHash("sha256").update(token).digest("hex")]);
    await db.query("insert into posts(id,author_id,body,province,created_at) values($1,$2,'A friendly synthetic conversation.','Belleville, ON',now()-interval '1 minute')", [randomUUID(),author]);
  } finally { await db.close(); }

  const sock = createServer(); await new Promise(r => sock.listen(0,"127.0.0.1",r));
  const port = sock.address().port; await new Promise(r => sock.close(r));
  const base = "http://127.0.0.1:"+port;
  const env = { ...process.env, DATA_DIR:dir, PORT:String(port), NEXT_TELEMETRY_DISABLED:"1", GIVER_ADULT_ELIGIBILITY:"1", GIVER_APNS_ENABLED:"0", PASSWORD_EMAIL_RECOVERY_ENABLED:"0" };
  for (const key of Object.keys(env)) if (/^(DATABASE_URL|FLY_|CURSOR_APP_ID|RESEND_|GIVER_APNS_PRIVATE_KEY|GIPHY_|LIVEKIT_|FREE_NEWS_API|NEWS_API|PODCAST_)/.test(key)) delete env[key];
  // Local-only fixed server clock so this one-time display can still be tested after Jan 1.
  // Preserve actual Date construction and only override Date.now in this isolated test subprocess.
  const clockFile = join(dir, "clock.cjs");
  await writeFile(clockFile, "const real=Date.now.bind(Date);const started=real();Date.now=()=>"+(START-120_000)+"+(real()-started);");
  app = spawn(process.execPath, ["--require",clockFile,resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"], {env,stdio:["ignore","pipe","pipe"]});
  app.stdout.on("data",x=>log+=x); app.stderr.on("data",x=>log+=x);
  let healthy = false;
  for (let i=0;i<100;i++) { try { healthy=(await fetch(base+"/api/health")).ok; if(healthy)break; }catch{} await pause(200); }
  assert.ok(healthy,"fixture server health");
  browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});

  for (const {width,theme,signedIn,motion,tz} of [
    {width:390,theme:"dark",signedIn:true,motion:"no-preference",tz:"America/Toronto"},
    {width:1280,theme:"light",signedIn:true,motion:"no-preference",tz:"Asia/Tokyo"},
    {width:320,theme:"light",signedIn:false,motion:"reduce",tz:"America/Vancouver"}
  ]) {
    const context=await browser.newContext({viewport:{width,height:844},isMobile:width<500,hasTouch:width<500,deviceScaleFactor:1,serviceWorkers:"block",reducedMotion:motion,timezoneId:tz});
    try {
      await context.route("**/*",route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
      if(signedIn) await context.addCookies([{name:"nl_session",value:token,url:base}]);
      await context.addInitScript(({id,theme})=>{localStorage.setItem("nl-theme",theme);localStorage.setItem("giver-install-dismissed","1");localStorage.setItem("giver-aggregate-usage:"+id,"decline");},{id,theme});
      const page=await context.newPage();
      page.setDefaultTimeout(15000);
      await page.clock.install({time:new Date(START-90_000)});
      await page.goto(base);
      if(signedIn) await page.getByText("A friendly synthetic conversation.",{exact:true}).waitFor();
      else await page.getByRole("button",{name:/sign in/i}).first().waitFor();
      await exists(page,greeting,0);
      await page.clock.pauseAt(new Date(START-1));
      await exists(page,greeting,0);
      await page.clock.runFor(1);
      // Let the browser commit React's scheduled update without advancing the event clock.
      await exists(page,greeting,1);
      assert.match(await page.locator(greeting).innerText(),/Happy New Year, Giv’er/);
      assert.equal(await page.locator(greeting).isVisible(),true);
      await exists(page,sky,1);
      const overlay=page.locator(sky);
      assert.equal(await overlay.getAttribute("aria-hidden"),"true");
      assert.equal(await overlay.evaluate(e=>getComputedStyle(e).pointerEvents),"none");
      assert.equal(await overlay.locator("svg").count(),3);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"no horizontal overflow");
      if(motion==="reduce") {
        assert.equal(await overlay.isVisible(),false);
        assert.equal(await page.getByRole("button",{name:"Pause fireworks"}).isVisible(),false);
      } else {
        assert.equal(await overlay.isVisible(),true);
        const burst=overlay.locator("svg").first();
        assert.notEqual(await burst.evaluate(e=>getComputedStyle(e).animationName),"none");
        assert.equal(await burst.evaluate(e=>getComputedStyle(e).animationDuration),"11s");
        await page.getByRole("button",{name:"Pause fireworks"}).click();
        await exists(page,sky,0);
        await page.getByRole("button",{name:"Resume fireworks"}).click();
        await exists(page,sky,1);
        if(signedIn) {
          const editor=page.locator(".composer").first().getByRole("textbox",{name:"Write a post"});
          await editor.click(); await editor.fill("A draft stays in place through midnight.");
          assert.equal(await editor.inputValue(),"A draft stays in place through midnight.");
        }
      }
      // A direct non-Home route never gets any celebration, while a new Home page
      // loaded during the active interval does.
      const other=await context.newPage();
      await other.clock.install({time:new Date(START+60_000)});
      await other.goto(base+"/charter");
      await other.getByRole("heading").first().waitFor();
      await exists(other,greeting,0);
      await other.goto(base);
      if(signedIn) await other.getByText("A friendly synthetic conversation.",{exact:true}).waitFor();
      else await other.getByRole("button",{name:/sign in/i}).first().waitFor();
      await exists(other,greeting,1);
      await other.close();

      await page.clock.fastForward(END - await page.evaluate(()=>Date.now()) - 1);
      await exists(page,greeting,1);
      await page.clock.runFor(1);
      await exists(page,greeting,0);
      await exists(page,sky,0);
      await page.clock.runFor(65_000);
      await exists(page,greeting,0);
      if(signedIn) {
        const editor=page.locator(".composer").first().getByRole("textbox",{name:"Write a post"});
        assert.ok(await editor.isVisible());
        assert.equal(await editor.inputValue(),"A draft stays in place through midnight.");
      }
      console.log("PASS "+JSON.stringify({width,theme,signedIn,motion,tz,start:"exact",end:"exact",otherRoutes:"off",reloadedHome:"on",nonBlocking:true}));
    } finally { await context.close(); }
  }
  console.log("PASS actual Home desktop/mobile, exact boundary, reduced motion, route isolation and post draft retention");
} catch(error){console.error(log.slice(-10000));throw error;}
finally {
  await browser?.close();
  if(app&&app.exitCode===null){app.kill("SIGTERM");await Promise.race([new Promise(r=>app.once("exit",r)),pause(3000)]);if(app.exitCode===null)app.kill("SIGKILL");}
  await rm(dir,{recursive:true,force:true});
}
