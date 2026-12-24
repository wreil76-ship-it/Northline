import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_DRIVER_PATH + "/node_modules/playwright");
const browser = await chromium.launch({ headless: true });
try {
  const base = process.env.BASE_URL || "http://127.0.0.1:3000";
  for (const viewport of [{width:390,height:844},{width:1440,height:900}]) {
    const ctx = await browser.newContext({viewport, reducedMotion:"no-preference"});
    const page = await ctx.newPage();
    await page.goto(base, {waitUntil:"domcontentloaded"});
    const banner=page.locator(".christmas-greeting");
    if (Date.now() >= Date.parse("2026-12-26T05:00:00Z")) {
      assert.equal(await banner.count(),0);
      await ctx.close();continue;
    }
    await banner.waitFor({state:"visible"});
    await page.getByText("Opening Giv’er…",{exact:true}).waitFor({state:"hidden"});
    assert.match(await banner.innerText(), /Merry Christmas from Giv’er/);
    assert.equal(await page.locator("html").getAttribute("data-giver-christmas"),"on");
    assert.equal(await banner.evaluate(e=>getComputedStyle(e,"::before").pointerEvents),"none");
    const originalBody=await page.evaluate(()=>({background:getComputedStyle(document.body).backgroundImage, panel:getComputedStyle(document.documentElement).getPropertyValue("--bg-elev").trim(),snow:getComputedStyle(document.body,"::after").animationName,hit:getComputedStyle(document.body,"::after").pointerEvents}));
    assert.match(originalBody.background,/christmas-forest\.svg/);
    assert.equal(originalBody.panel,"#183331");
    assert.equal(originalBody.snow,"giver-christmas-snow");
    assert.equal(originalBody.hit,"none");
    const asset=await page.request.get(base+"/christmas-forest.svg");
    assert.equal(asset.status(),200);
    assert.match(await asset.text(),/<svg/);
    // Test the mobile feed styling with non-user fixture content on the actual loaded stylesheet.
    await page.evaluate(()=>{const f=document.createElement("div");f.id="holiday-test-fixture";f.innerHTML='<div class="shell"><main class="main"><header class="topbar">Home</header><div class="composer"><textarea aria-label="Fixture post"></textarea></div><div class="post">A sample post</div></main></div>';document.body.append(f)});
    const fixture=page.locator("#holiday-test-fixture");
    assert.match(await fixture.locator(".composer").evaluate(e=>getComputedStyle(e).backgroundImage),/christmas-forest\.svg/);
    assert.equal(await fixture.locator(".main").evaluate(e=>getComputedStyle(e).backgroundColor),"rgb(24, 51, 49)");
    await page.evaluate(()=>document.documentElement.dataset.theme="light");
    assert.equal(await fixture.locator(".main").evaluate(e=>getComputedStyle(e).backgroundColor),"rgb(245, 251, 247)");
    await page.evaluate(()=>{document.documentElement.dataset.theme="dark";document.querySelector("#holiday-test-fixture")?.remove()});
    const toggle=page.getByRole("button",{name:"Pause snow"});
    await toggle.click();
    await page.waitForFunction(()=>document.querySelector(".christmas-greeting")?.getAttribute("data-snow")==="paused");
    assert.equal(await banner.evaluate(e=>getComputedStyle(e,"::before").animationPlayState),"paused");
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body,"::after").animationPlayState),"paused");
    await page.getByRole("button",{name:"Resume snow"}).click();
    await page.waitForFunction(()=>document.querySelector(".christmas-greeting")?.getAttribute("data-snow")==="falling");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.evaluate(()=>delete document.documentElement.dataset.giverChristmas);
    assert.equal(await banner.isVisible(),false);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundImage),"none");
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body,"::after").animationName),"none");
    assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue("--bg-elev").trim()),"#171c24");
    await ctx.close();
  }
  const reduced=await browser.newContext({viewport:{width:390,height:844},reducedMotion:"reduce"});
  const page=await reduced.newPage();
  await page.goto(base+"/support");
  if(await page.locator(".christmas-greeting").count()){
    assert.equal(await page.locator(".christmas-greeting").evaluate(e=>getComputedStyle(e,"::before").animationName),"none");
    assert.equal(await page.getByRole("button",{name:"Pause snow"}).isVisible(),false);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body,"::after").animationName),"none");
  }
  assert.equal(await page.getByRole("heading",{name:/support/i}).count()>0,true);
  await reduced.close();
  console.log("Actual desktop/mobile greeting, pause/resume, reduced motion, normal restoration and support page passed.");
} finally { await browser.close(); }
