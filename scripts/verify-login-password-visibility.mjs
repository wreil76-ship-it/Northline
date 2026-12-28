// Isolated website and browser only: synthetic account, no real credentials or external network.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
const dir=await mkdtemp(join(tmpdir(),"giver-login-eye-"));
const portServer=createServer();await new Promise(r=>portServer.listen(0,"127.0.0.1",r));const port=portServer.address().port;await new Promise(r=>portServer.close(r));const base="http://127.0.0.1:"+port;
const env={...process.env,DATA_DIR:dir,PORT:String(port),NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",GIVER_ADULT_ELIGIBILITY:"1",ADMIN_HANDLES:"synthetic-owner",GIVER_PODCASTS_ENABLED:"0"};
for(const key of ["DATABASE_URL","DATABASE_URL_UNPOOLED","FLY_APP_NAME","CURSOR_APP_ID","RESEND_API_KEY","GIVER_APNS_PRIVATE_KEY","TRUST_PROXY"])delete env[key];
const server=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"start","--port",String(port),"--hostname","127.0.0.1"],{env,stdio:"ignore"});
let browser;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const password="SyntheticEye123!";const handle="syntheticeye";
try{
 let started=false;for(let i=0;i<120;i++){try{const r=await fetch(base+"/api/health");if(r.ok){started=true;break;}}catch{}await sleep(250);}assert.ok(started,"Disposable server unavailable");
 const signup=await fetch(base+"/api/auth/signup",{method:"POST",headers:{origin:base,"sec-fetch-site":"same-origin","content-type":"application/json"},body:JSON.stringify({handle,displayName:"Synthetic Eye",email:"synthetic-eye@example.test",password,eligibility:"adult"})});assert.equal(signup.status,200,"Synthetic signup failed");
 const driver=process.env.PLAYWRIGHT_DRIVER_PATH;assert.ok(driver,"Browser driver required");
 const {chromium}=createRequire(join(driver,"package.json"))("playwright");
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:["--no-sandbox"]});
 for(const width of [320,390]){
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});
  await ctx.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  const page=await ctx.newPage();let submits=0;page.on("request",r=>{if(r.url()===base+"/api/auth/login"&&r.method()==="POST")submits++;});
  await page.goto(base);const input=page.getByLabel("Password",{exact:true}),eye=page.getByRole("button",{name:"Show password",exact:true}),hide=page.getByRole("button",{name:"Hide password",exact:true});
  await input.waitFor();assert.equal(await input.getAttribute("type"),"password");assert.equal(await input.getAttribute("autocomplete"),"current-password");assert.equal(await input.getAttribute("name"),"password");assert.equal(await eye.getAttribute("type"),"button");
  const box=await eye.boundingBox(),field=await input.boundingBox();assert.ok(box.width>=44&&box.height>=44);assert.ok(field.x+field.width<=box.x&&box.x+box.width<=width+1);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await input.fill("SyntheticWrong123!");await eye.tap();assert.equal(await input.getAttribute("type"),"text");assert.equal(await input.inputValue(),"SyntheticWrong123!");await hide.tap();assert.equal(await input.getAttribute("type"),"password");
  await input.focus();await page.keyboard.press("Tab");assert.equal(await eye.evaluate(e=>document.activeElement===e),true);await page.keyboard.press("Enter");assert.equal(await input.getAttribute("type"),"text");assert.equal(await hide.evaluate(e=>document.activeElement===e),true);await page.keyboard.press("Space");assert.equal(await input.getAttribute("type"),"password");assert.equal(submits,0);
  await eye.tap();await page.getByRole("button",{name:"Need an account? Sign up"}).click();await page.getByRole("button",{name:"Already have an account? Sign in"}).click();await input.waitFor();assert.equal(await input.getAttribute("type"),"password");assert.equal(await input.inputValue(),"");
  await input.fill("TempReset123!");await eye.tap();await input.evaluate(el=>el.form.reset());assert.equal(await input.getAttribute("type"),"password");assert.equal(await input.inputValue(),"");assert.equal(submits,0);
  await page.getByLabel("Email or @username").fill(handle);await input.fill("SyntheticWrong123!");await eye.tap();
  const wrong=page.waitForResponse(r=>r.url()===base+"/api/auth/login"&&r.request().method()==="POST");await page.getByRole("button",{name:"Sign in",exact:true}).click();assert.equal((await wrong).status(),401);await page.getByText("Those sign-in details did not match.").waitFor();assert.equal(await input.getAttribute("type"),"password");assert.equal(await input.inputValue(),"SyntheticWrong123!");
  // Emulate browser/password-manager assignment without React input events.
  await input.evaluate((el,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,value);},password);
  await eye.tap();assert.equal(await input.inputValue(),password);await hide.tap();assert.equal(await input.inputValue(),password);await eye.tap();
  const good=page.waitForResponse(r=>r.url()===base+"/api/auth/login"&&r.request().method()==="POST");await page.getByRole("button",{name:"Sign in",exact:true}).click();assert.equal((await good).status(),200);
  const me=await ctx.request.get(base+"/api/me");assert.equal(me.status(),200);assert.equal(submits,2);await ctx.close();
 }
 console.log("320px and 390px mobile sign-in visibility: default hidden, touch/keyboard, stable value/autofill, reset/mode hide, 401 wrong and 200 correct, no toggle submissions verified.");
}finally{await browser?.close();server.kill("SIGTERM");await new Promise(r=>{if(server.exitCode!==null)r();else server.once("exit",r);});await rm(dir,{recursive:true,force:true});}
