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
    const toggle=page.getByRole("button",{name:"Pause snow"});
    await toggle.click();
    await page.waitForFunction(()=>document.querySelector(".christmas-greeting")?.getAttribute("data-snow")==="paused");
    assert.equal(await banner.evaluate(e=>getComputedStyle(e,"::before").animationPlayState),"paused");
    await page.getByRole("button",{name:"Resume snow"}).click();
    await page.waitForFunction(()=>document.querySelector(".christmas-greeting")?.getAttribute("data-snow")==="falling");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await page.evaluate(()=>delete document.documentElement.dataset.giverChristmas);
    assert.equal(await banner.isVisible(),false);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundImage),"none");
    await ctx.close();
  }
  const reduced=await browser.newContext({viewport:{width:390,height:844},reducedMotion:"reduce"});
  const page=await reduced.newPage();
  await page.goto(base+"/support");
  if(await page.locator(".christmas-greeting").count()){
    assert.equal(await page.locator(".christmas-greeting").evaluate(e=>getComputedStyle(e,"::before").animationName),"none");
    assert.equal(await page.getByRole("button",{name:"Pause snow"}).isVisible(),false);
  }
  assert.equal(await page.getByRole("heading",{name:/support/i}).count()>0,true);
  await reduced.close();
  console.log("Actual desktop/mobile greeting, pause/resume, reduced motion, normal restoration and support page passed.");
} finally { await browser.close(); }
