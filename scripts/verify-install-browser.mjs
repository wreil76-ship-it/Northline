// Synthetic browser/device identities against an isolated Giv'er server.
// Exercises instructions, not an actual iPadOS Share sheet or TestFlight install.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {resolve} from "node:path";
const base=process.env.BASE_URL??"http://127.0.0.1:3000";
const driver=createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH??".","package.json"));
const {chromium}=driver("playwright");
const browser=await chromium.launch({headless:true,args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
const chrome="Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.7390.47 Mobile/15E148 Safari/604.1";
const safari="Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1";
const desktopMode="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
async function newPage({ua,platform="iPad",touch=5,standalone=false,mobile=true}){
  const context=await browser.newContext({viewport:{width:1024,height:768},isMobile:mobile,hasTouch:touch>0,userAgent:ua});
  await context.addInitScript(({platform,touch,standalone})=>{
    Object.defineProperty(navigator,"platform",{configurable:true,value:platform});
    Object.defineProperty(navigator,"maxTouchPoints",{configurable:true,value:touch});
    Object.defineProperty(navigator,"standalone",{configurable:true,value:standalone});
  },{platform,touch,standalone});
  await context.route("**/*",route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  const page=await context.newPage();await page.goto(base);
  await page.getByText("Need an account? Sign up",{exact:true}).waitFor();
  return {context,page,banner:page.getByRole("dialog",{name:"Install Giv'er"})};
}
try{
  let first=true;
  for(const [ua,platform,expected] of [
    [chrome,"iPad","In Chrome, tap Share beside the address bar"],
    [desktopMode,"MacIntel","In Chrome, tap Share beside the address bar"],
    [safari,"iPad","In Safari, tap Share"],
    [safari+" Twitter for iPad","iPad","Look for Add to Home Screen in the Share menu"],
    [chrome.replace("iPad; CPU OS","iPhone; CPU iPhone OS"),"iPhone","In Chrome, tap Share beside the address bar"]
  ]){
    const {context,page,banner}=await newPage({ua,platform});
    await banner.getByText("Add Giv’er website to Home Screen").waitFor();
    await banner.getByText(expected,{exact:false}).waitFor();
    // No web page can programmatically open the iPadOS Home Screen install sheet.
    assert.equal(await banner.getByRole("button",{name:"Install",exact:true}).count(),0);
    assert.ok(await banner.getByRole("link",{name:"Website or native TestFlight app? Installation help."}).isVisible());
    if(first){
      first=false;
      const manifestHref=await page.locator("link[rel=manifest]").getAttribute("href");
      assert.equal(manifestHref,"/manifest.webmanifest");
      const manifestResponse=await context.request.get(base+manifestHref);
      assert.ok(manifestResponse.ok());const manifest=await manifestResponse.json();
      assert.equal(manifest.display,"standalone");assert.equal(manifest.start_url,"/");assert.equal(manifest.scope,"/");
      assert.ok(manifest.icons.some(i=>i.sizes==="192x192")&&manifest.icons.some(i=>i.sizes==="512x512"));
      for(const url of ["/apple-touch-icon.png","/icons/icon-192.png","/icons/icon-512.png","/sw.js"])assert.ok((await context.request.get(base+url)).ok(),url);
      await banner.getByRole("link",{name:"Website or native TestFlight app? Installation help."}).click();
      await page.getByRole("heading",{name:"Website app on your Home Screen"}).waitFor();
      await page.getByRole("heading",{name:"Native iPhone beta in TestFlight"}).waitFor();
      assert.ok(page.url().endsWith("/support#install"));
      assert.ok(await page.getByText("The current beta targets iPhone on iOS 17 or later",{exact:false}).isVisible());
      assert.equal(await page.getByRole("link",{name:"Apple TestFlight",exact:true}).getAttribute("href"),"https://apps.apple.com/app/testflight/id899247664");
      assert.equal(await page.getByRole("link",{name:"Apple's TestFlight installation instructions"}).getAttribute("href"),"https://testflight.apple.com/");
      assert.equal(await page.getByRole("link",{name:"Chrome instructions"}).getAttribute("href"),"https://support.google.com/chrome/answer/15085120?co=GENIE.Platform%3DiOS");
    }
    await banner.getByRole("button",{name:"Not now"}).click();
    await page.reload();await page.waitForLoadState("networkidle");assert.equal(await banner.count(),0);
    await context.close();
  }
  // The installed web app must not show installation instructions again.
  const standalone=await newPage({ua:chrome,standalone:true});
  assert.equal(await standalone.banner.count(),0);await standalone.context.close();
  // Existing desktop install prompt behavior remains intact (mock the OS event).
  const desktop=await newPage({ua:desktopMode,platform:"MacIntel",touch:0,mobile:false});
  await desktop.page.evaluate(()=>{
    const event=new Event("beforeinstallprompt",{cancelable:true});
    Object.assign(event,{prompt:async()=>{window.__giverSyntheticInstallPrompt=true;},userChoice:Promise.resolve({outcome:"accepted"})});
    window.dispatchEvent(event);
  });
  await desktop.banner.getByRole("button",{name:"Install",exact:true}).click();
  assert.ok(await desktop.page.evaluate(()=>Boolean(window.__giverSyntheticInstallPrompt)));
  await desktop.banner.waitFor({state:"detached"});await desktop.context.close();
  console.log("PASS: iPad Chrome mobile/desktop, Safari, embedded-browser and iPhone guidance; PWA assets; Website vs TestFlight support; dismiss/standalone and desktop install prompt.");
}finally{await browser.close();}
