// Actual mobile-sized browser with isolated local app and synthetic video only.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_DRIVER_PATH ?? ".", "package.json"))("playwright");
const dir = await mkdtemp(join(tmpdir(), "giver-video-composer-"));
const sock = createServer();
await new Promise(r=>sock.listen(0,"127.0.0.1",r));
const port=sock.address().port;
await new Promise(r=>sock.close(r));
const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:join(dir,"data"),NEXT_TELEMETRY_DISABLED:"1",PASSWORD_EMAIL_RECOVERY_ENABLED:"0",GIVER_APNS_ENABLED:"0"};
for (const key of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","GIPHY_WEB_KEY"]) delete env[key];
const app=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{env,stdio:["ignore","ignore","inherit"]});
let browser;
try {
  let ready=false;
  for(let i=0;i<100;i++){try {ready=(await fetch(base+"/api/health")).ok;if(ready)break;}catch{}await delay(150);}
  assert.ok(ready,"Local app did not start");
  const cookies=new Map();
  function jar(response){for(const c of response.headers.getSetCookie()){const kv=c.split(";")[0],i=kv.indexOf("=");cookies.set(kv.slice(0,i),kv.slice(i+1));}}
  jar(await fetch(base+"/api/me"));
  const signup=await fetch(base+"/api/auth/signup",{method:"POST",headers:{origin:base,cookie:[...cookies].map(([k,v])=>k+"="+v).join("; "),"content-type":"application/json","x-csrf-token":cookies.get("nl_csrf")??""},body:JSON.stringify({email:"browserposter@example.test",handle:"browserposter",displayName:"Synthetic browser",password:"not-a-real-password1"})});
  assert.equal(signup.status,200,await signup.clone().text());jar(signup);
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"]});
  const ctx=await browser.newContext({viewport:{width:390,height:780},hasTouch:true,isMobile:true,serviceWorkers:"block"});
  await ctx.route("**/*",route=>new URL(route.request().url()).origin===base || route.request().url().startsWith("blob:") ? route.continue():route.abort());
  await ctx.addCookies([...cookies].map(([name,value])=>({name,value,url:base})));
  const page=await ctx.newPage();
  let videoRequests=0;
  page.on("request",r=>{if(r.method()==="POST"&&new URL(r.url()).pathname==="/api/videos")videoRequests++;});
  const ff=(seconds,name)=>{const file=join(dir,name);execFileSync("ffmpeg",["-nostdin","-v","error","-y","-f","lavfi","-i","testsrc2=size=320x240:rate=2","-t",String(seconds),"-c:v","libx264","-threads","1","-pix_fmt","yuv420p",file]);return file;};
  const tooLong=ff(181,"too-long.mp4"),good=ff(150,"good.mp4");
  await page.goto(base);
  const composer=page.locator(".composer").first();
  const draft=composer.getByRole("textbox",{name:"Write a post",exact:true});
  await draft.click();await draft.fill("Synthetic draft retained");
  assert.ok(await composer.getByText(/180 seconds, 40 MB and 1080p/).isVisible());
  const file=composer.locator('input[type="file"]');
  await file.setInputFiles(tooLong);
  await composer.getByRole("alert").filter({hasText:"Choose a video no longer than 180 seconds."}).waitFor({timeout:15000});
  assert.equal(await composer.getByRole("button",{name:"Full Send",exact:true}).isDisabled(),true);
  assert.equal(videoRequests,0,"Too-long video must not be uploaded");
  await composer.getByRole("button",{name:"Remove",exact:true}).click();
  assert.equal(await draft.inputValue(),"Synthetic draft retained");
  await file.setInputFiles(good);
  await page.waitForFunction(()=>{const video=document.querySelector('video[aria-label="Video preview"]');return video && video.readyState>=1 && video.duration>=149.4;});
  const result=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/videos",{timeout:120000});
  const posted=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/posts",{timeout:120000});
  await composer.getByRole("button",{name:"Full Send",exact:true}).click();
  assert.equal((await result).status(),201);
  const published=await posted;
  assert.equal(published.status(),201);
  const payload=await published.json();
  assert.equal(payload.post.body,"Synthetic draft retained");
  assert.equal(payload.post.mediaKind,"video");
  await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Write a post"]')?.value==="");
  await page.locator("article.post").getByText("Synthetic draft retained",{exact:true}).waitFor();
  assert.equal(videoRequests,1);
  assert.equal(await draft.inputValue(),"");
  console.log("PASS: mobile composer rejects 181 seconds before upload, preserves draft, and publishes 150 seconds through real UI.");
} finally {
  await browser?.close();
  if(app.exitCode===null&&app.signalCode===null){app.kill("SIGTERM");await new Promise(r=>app.once("exit",r));}
  await rm(dir,{recursive:true,force:true});
}
