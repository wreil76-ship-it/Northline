// Actual production web UI against a disposable synthetic DB, no production or provider requests.
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
const requireBrowser=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=requireBrowser("playwright");
const dir=await mkdtemp(join(tmpdir(),"giver-layout-fixture-"));
const id=randomUUID(),token=randomBytes(32).toString("base64url"),handle="syntheticnavowner";
const name="Synthetic navigation owner with a long name";
const db=new PGlite(join(dir,"db"));
try{
  await db.exec("create table schema_migrations (name text primary key)");
  for(const file of (await readdir("migrations")).filter(x=>x.endsWith(".sql")).sort()){
    await db.exec(await readFile(join("migrations",file),"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[file]);
  }
  await db.query("insert into users(id,handle,display_name,email,password_hash,province,role,age_band,age_declared_at) values($1,$2,$3,$4,'fixture-only','Belleville, ON','moderator','adult',now())",[id,handle,name,handle+"@fixture.invalid"]);
  await db.query("insert into sessions(user_id,token_hash) values($1,$2)",[id,createHash("sha256").update(token).digest("hex")]);
  for(let i=0;i<22;i++)await db.query("insert into posts(id,author_id,body,province,created_at) values($1,$2,$3,$4,now()-($5::int * interval '1 minute'))",[randomUUID(),id,"Synthetic navigation post "+i+". A longer harmless paragraph to create a scrollable local feed. ".repeat(2),i%2===0?"Belleville, ON":"Ontario",i]);
}finally{await db.close();}
const socket=createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));const port=socket.address().port;await new Promise(r=>socket.close(r));
const base="http://127.0.0.1:"+port,env={...process.env,DATA_DIR:dir,PORT:String(port),NEXT_TELEMETRY_DISABLED:"1",ADMIN_HANDLES:handle,GIVER_APNS_ENABLED:"0",GIVER_ADULT_ELIGIBILITY:"1",PASSWORD_EMAIL_RECOVERY_ENABLED:"0"};
for(const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"])delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:["ignore","pipe","pipe"]});
let log="";app.stdout.on("data",x=>log+=x);app.stderr.on("data",x=>log+=x);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let browser;
try{
  let healthy=false;for(let i=0;i<100;i++){try{healthy=(await fetch(base+"/api/health")).ok;if(healthy)break;}catch{}await delay(200);}assert.ok(healthy,"isolated server must start");
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
  const context=await browser.newContext({viewport:{width:820,height:720},isMobile:true,hasTouch:true,deviceScaleFactor:1,userAgent:"Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1",serviceWorkers:"block"});
  await context.addCookies([{name:"nl_session",value:token,url:base}]);
  await context.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const page=await context.newPage();
  const banner=page.getByRole("dialog",{name:"Install Giv'er"});
  async function checkNoHorizontal(label){
    const w=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,viewport:innerWidth}));
    assert.ok(w.scroll<=w.viewport+2,label+" no horizontal document overflow "+JSON.stringify(w));
  }
  async function atWidth(width,height=720,large=false){
    await page.setViewportSize({width,height});await page.goto(base);
    await page.getByRole("heading",{name:"Home",exact:true}).waitFor();
    await page.getByText("Synthetic navigation post 0.",{exact:false}).first().waitFor();
    await banner.waitFor();
    if(large)await page.evaluate(()=>document.documentElement.style.fontSize="125%");
    await checkNoHorizontal(width+" initial");
    assert.equal(await page.locator(".mobile-nav").isVisible(),width<=760);
    assert.equal(await page.locator(".rail").isVisible(),width>760);
    assert.equal(await page.locator(".home-location-filter").isVisible(),false,"location filter is compact by default");
    const locationButton=page.getByRole("button",{name:"Location",exact:true});await locationButton.click();
    assert.ok(await page.locator(".home-location-filter").isVisible(),"location form remains discoverable");
    await locationButton.click();
    assert.ok(await page.getByRole("button",{name:"Trending",exact:true}).isVisible());
    await page.evaluate(()=>scrollTo(0,800));await page.waitForFunction(()=>scrollY>600);
    const g=await page.evaluate(()=>{
      const box=s=>{const e=document.querySelector(s),r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height,scroll:e.scrollHeight,client:e.clientHeight,position:getComputedStyle(e).position};};
      return {width:innerWidth,y:scrollY,rail:box(".rail"),top:box(".topbar"),banner:box(".install-banner"),nav:box(".mobile-nav"),theme:document.documentElement.dataset.theme};
    });
    assert.ok(g.banner.bottom<1 && g.banner.position!=="sticky",width+" banner travels with page");
    assert.ok(g.top.top>=-2&&g.top.top<=24,width+" title remains visible "+JSON.stringify(g.top));
    if(width>760){
      assert.ok(g.rail.top>=-2&&g.rail.top<=24,width+" rail remains visible");
      assert.equal(g.rail.position,"sticky");
      assert.ok(g.rail.bottom<=height+2,width+" rail bounded by viewport");
      const prior=await page.evaluate(()=>scrollY);
      await page.locator(".rail").evaluate(el=>el.scrollTop=el.scrollHeight);
      const after=await page.evaluate(()=>({y:scrollY,rail:document.querySelector(".rail").scrollTop}));
      assert.equal(after.y,prior,"rail scroll does not move feed");
      if(g.rail.scroll>g.rail.client+2)assert.ok(after.rail>0,"short rail can scroll to all controls");
      const profile=page.locator(".mechip");
      assert.ok(await profile.isVisible(),"profile in desktop/tablet rail");
      await profile.focus();
      assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute("aria-label")),name+" profile");
      const rect=await profile.boundingBox();assert.ok(rect&&rect.y>=-1&&rect.y+rect.height<=height+2,"profile focus visible within rail");
    }else{
      assert.ok(g.nav.top>=0&&g.nav.bottom<=height+2,width+" bottom nav visible");
      await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
      const reserve=await page.evaluate(()=>({padding:parseFloat(getComputedStyle(document.querySelector(".shell")).paddingBottom),nav:document.querySelector(".mobile-nav").getBoundingClientRect().height}));
      assert.ok(reserve.padding>=reserve.nav,"fixed nav reserves content space");
    }
    await checkNoHorizontal(width+" scrolled");
    console.log("Synthetic browser geometry",JSON.stringify({width,height,large,theme:g.theme,documentY:g.y,titleTop:g.top.top,railTop:g.rail.top,railHeight:g.rail.height,railScrollable:g.rail.scroll>g.rail.client,bannerBottom:g.banner.bottom,navHeight:g.nav.height}));
  }
  for(const w of [320,390,760,761,768,820,1024,1100,1101,1180])await atWidth(w);
  await atWidth(768,530,true);
  // Custom location is a real form and calls the actual source-backed filtered feed.
  await page.evaluate(()=>scrollTo(0,0));
  await page.getByRole("button",{name:"Location",exact:true}).click();
  await page.getByLabel("Filter by city, region or country (optional)").fill("Belleville, ON");
  await page.getByRole("button",{name:"Apply location"}).click();
  await page.waitForURL(u=>u.searchParams.get("location")==="Belleville, ON");
  await page.getByText("Synthetic navigation post 0.",{exact:false}).first().waitFor();
  await page.waitForFunction(()=>!document.body.textContent.includes("Synthetic navigation post 1."));
  await page.getByRole("button",{name:"Anywhere",exact:true}).click();
  await page.waitForURL(u=>!u.searchParams.has("location"));
  await page.getByText("Synthetic navigation post 1.",{exact:false}).first().waitFor();
  // Profile accessible directly from compressed rail; this is the existing real route.
  await page.locator(".mechip").click();
  await page.waitForURL("**/u/"+handle);
  await page.getByRole("link",{name:"Edit profile",exact:true}).waitFor();
  await page.getByRole("link",{name:"Home",exact:true}).filter({visible:true}).first().click();
  await page.getByRole("heading",{name:"Home",exact:true}).waitFor();
  await page.locator(".rail").getByRole("button",{name:"Account menu for "+name,exact:true}).click();
  await page.locator(".rail").getByRole("button",{name:"Light mode",exact:true}).click();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==="light");
  await atWidth(820,640,true);
  await banner.getByRole("button",{name:"Not now"}).click();
  await page.reload();await page.getByRole("heading",{name:"Home",exact:true}).waitFor();
  assert.equal(await banner.count(),0,"dismissal survives reload");
  await context.close();
  console.log("PASS: actual local signed-in UI navigation at ten widths, short rail/large text, dark/light, keyboard focus, real custom-location/profile entry, installation dismissal and mobile bottom reserve. Chromium viewport simulation; real iPad Safari/installed status-bar safe-area still needs device validation.");
}catch(error){console.error(log.slice(-10000));throw error;}finally{await browser?.close();if(app.exitCode===null){app.kill("SIGTERM");await new Promise(r=>app.once("exit",r));}await rm(dir,{recursive:true,force:true});}
