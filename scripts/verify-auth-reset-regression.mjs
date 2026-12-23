// Starts its own isolated local dev server and intercepts every Resend request.
// Never run this against Fly or a real member account. No credentials or mail leave the process.
import { strict as assert } from "node:assert";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

const dir = await mkdtemp(join(tmpdir(), "giver-email-reset-test-"));
const inbox = join(dir, "mock-inbox.ndjson");
const mock = join(dir, "mock.mjs");
const freePort = createServer();
await new Promise((done) => freePort.listen(0, "127.0.0.1", done));
const port = freePort.address().port;
await new Promise((done) => freePort.close(done));
const base = `http://127.0.0.1:${port}`;
await writeFile(mock, `
import { appendFile } from "node:fs/promises";
const realFetch = globalThis.fetch;
globalThis.fetch = async function(input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "https://api.resend.com/emails") {
    const message = JSON.parse(init.body);
    if (!message.to.every((email) => email.endsWith("@giver.test"))) throw Error("Mock refused recipient");
    await appendFile(${JSON.stringify(inbox)}, JSON.stringify(message) + "\\n");
    return new Response(JSON.stringify({ id: "mock" }), { status: message.to[0].startsWith("failed") ? 502 : 200 });
  }
  if (/resend\\.com/i.test(url)) throw Error("Mock refused unexpected provider URL");
  return realFetch(input, init);
};
`);
const env = { ...process.env, NODE_ENV: "development", DATA_DIR: dir, NEXT_TELEMETRY_DISABLED: "1",
  PASSWORD_EMAIL_RECOVERY_ENABLED: process.env.VERIFY_EMAIL_RECOVERY_DISABLED === "1" ? "0" : "1",
  RESEND_API_KEY: "synthetic-not-a-real-key", EMAIL_FROM: "Giv’er <recovery@giver.test>",
  NODE_OPTIONS: "--import=" + pathToFileURL(mock).href };
for (const key of ["DATABASE_URL", "FLY_APP_NAME", "CURSOR_APP_ID", "TRUST_PROXY", "RESEND_FROM"]) delete env[key];
const next = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--port", String(port), "--hostname", "127.0.0.1"], { env, stdio: ["ignore", "pipe", "pipe"] });
let logs = "";
next.stdout.on("data", (chunk) => { logs += chunk; });
next.stderr.on("data", (chunk) => { logs += chunk; });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
function jar() { return new Map(); }
async function request(path, { body, method = body ? "POST" : "GET", cookies = jar(), origin = base, native = false } = {}) {
  const headers = new Headers();
  if (!native || method !== "GET") headers.set("origin", origin);
  if (!native) headers.set("sec-fetch-site", origin === base ? "same-origin" : "cross-site");
  if (cookies.size) headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
  if (body) headers.set("content-type", "application/json");
  if (method !== "GET" && !native) headers.set("x-csrf-token", decodeURIComponent(cookies.get("nl_csrf") ?? ""));
  const response = await fetch(base + path, { headers, method, body: body && JSON.stringify(body) });
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const i = pair.indexOf("=");
    cookies.set(pair.slice(0, i), pair.slice(i + 1));
  }
  return { status: response.status, headers: response.headers, text: await response.text() };
}
function json(result) { return JSON.parse(result.text); }
async function messages() {
  try { return (await readFile(inbox, "utf8")).trim().split("\n").filter(Boolean).map(JSON.parse); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
}
async function waitMail(number) {
  for (let i = 0; i < 100; i += 1) {
    const list = await messages();
    if (list.length >= number) return list[number - 1];
    await sleep(150);
  }
  throw Error("No mock email received");
}
async function signup(handle, email, cookies) {
  const result = await request("/api/auth/signup", { body: { handle, displayName: handle, email, password: "OriginalTest123" }, cookies });
  assert.equal(result.status, 200);
  return json(result).recoveryCodes;
}
async function reset(token, password = "Replacement456") {
  return request("/api/auth/reset", { body: { token, password } });
}

const historical = process.env.EXPECT_AUTH_BUG === "1";
const visiblePassword = "NewVisibleTest456";
const earlierPassword = "PreviousInput123";
const expectedPassword = historical ? earlierPassword : visiblePassword;
const rejectedPassword = historical ? visiblePassword : earlierPassword;
let browser;
try {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(base + "/api/health")).ok) break; } catch {}
    if (i === 119) throw Error("Isolated dev server did not start");
    await sleep(250);
  }
  const oldSession = jar();
  const codes = await signup("resetowner", "Reset@Giver.Test", oldSession);
  const requested = await request("/api/auth/forgot", { body: { email: " RESET@GIVER.TEST " }, native:true });
  assert.equal(requested.status, 200);
  const mail = await waitMail(1);
  assert.deepEqual(mail.to, ["reset@giver.test"]);
  const link = new URL(mail.text.match(/https:\/\/[^\s]+/)[0]);
  assert.equal(link.origin, "https://joingiver.ca");
  assert.equal(link.pathname, "/reset-password");
  assert.equal(link.search, "");
  const token = new URLSearchParams(link.hash.slice(1)).get("token");
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);

  const driver = process.env.PLAYWRIGHT_DRIVER_PATH;
  if (!driver) throw Error("Isolated browser driver required");
  const { chromium } = createRequire(join(driver, "package.json"))("playwright");
  browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:390,height:844}, isMobile:true, hasTouch:true, serviceWorkers:"block"});
  // No browser network to real mail, YouTube, GIPHY, production or any other service.
  await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  page.on("response", response => {
    const url = new URL(response.url());
    if(url.origin===base && url.pathname.startsWith("/api/auth/")) console.log("Browser auth response",url.pathname,response.status());
  });
  page.on("pageerror", () => console.log("Browser runtime error"));
  await page.goto(base + link.pathname + link.hash);
  await page.getByRole("button", {name:"Update password",exact:true}).waitFor();
  const newField = page.getByLabel("New password",{exact:true});
  const confirmField = page.getByLabel("Confirm password",{exact:true});
  await newField.fill(earlierPassword);
  await confirmField.fill("Mismatch123");
  await page.getByRole("button",{name:"Update password",exact:true}).click();
  await page.getByRole("alert").filter({hasText:"Your passwords do not match."}).waitFor();
  console.log("Browser mismatch validation passed");
  await confirmField.fill(earlierPassword);
  // Simulate password manager/autofill changing actual DOM fields without
  // React input events. Both display the new value; old app sent stale state.
  const resultResponse = page.waitForResponse(response => response.url() === base + "/api/auth/reset" && response.request().method() === "POST");
  const domValuesMatch = await page.evaluate(value => {
    const fields = [...document.querySelectorAll('input[autocomplete="new-password"]')];
    if (fields.length !== 2) throw Error("Expected two password inputs");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    for (const field of fields) setter.call(field, value);
    const matches = fields.every(field => field.value === value);
    const form = fields[0].form;
    if (!form) throw Error("Expected recovery form");
    form.requestSubmit();
    return matches;
  }, visiblePassword);
  assert.ok(domValuesMatch);
  console.log("Browser DOM-only autofill submit initiated");
  assert.equal((await resultResponse).status(),200);
  await page.getByRole("status").filter({hasText:"Your password is updated"}).waitFor();
  console.log("Browser reset success verified");
  assert.equal(new URL(page.url()).hash,"");
  assert.equal((await request("/api/me",{cookies:oldSession})).status,200);
  assert.equal(json(await request("/api/me",{cookies:oldSession})).user,null);
  const login = (login,password,cookies=jar(),native=false) => request("/api/auth/login",{body:{login,password},cookies,native});
  assert.equal((await login("reset@giver.test","OriginalTest123")).status,401);
  assert.equal((await login("reset@giver.test",rejectedPassword)).status,401);
  const session=jar();
  const signed=await login(" RESET@GIVER.TEST ",expectedPassword,session);
  assert.equal(signed.status,200);
  assert.equal(json(await request("/api/me",{cookies:session})).user.handle,"resetowner");
  assert.equal((await login("RESETOWNER",expectedPassword)).status,200);
  assert.equal((await login(" @ResetOwner ",expectedPassword)).status,historical?401:200);
  assert.equal((await login("@@resetowner",expectedPassword)).status,401);
  assert.equal((await login("@reset@giver.test",expectedPassword)).status,401);
  assert.equal((await reset(token,expectedPassword)).status,401);
  assert.equal((await request("/api/auth/reset",{body:{login:"resetowner",recoveryCode:codes[0],password:"InvalidatedTest123"}})).status,401);

  console.log("API checks complete; testing browser sign in");
  await page.getByRole("link",{name:"Back to sign in"}).click();
  const loginField = page.getByPlaceholder(historical?"Handle or email":"Email or @username");
  await loginField.fill("@resetowner");
  await page.getByPlaceholder("Password",{exact:true}).fill(expectedPassword);
  const browserLogin=page.waitForResponse(response=>response.url()===base+"/api/auth/login" && response.request().method()==="POST");
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
  assert.equal((await browserLogin).status(),historical?401:200);
  if(historical){
    await loginField.fill("reset@giver.test");
    await page.getByPlaceholder("Password",{exact:true}).fill(expectedPassword);
    const good=page.waitForResponse(response=>response.url()===base+"/api/auth/login" && response.request().method()==="POST");
    await page.getByRole("button",{name:"Sign in",exact:true}).click();
    assert.equal((await good).status(),200);
  }
  await page.waitForFunction(async()=> Boolean((await fetch("/api/me",{cache:"no-store"}).then(r=>r.json())).user));
  await context.close();

  console.log("Browser sign in verified");
  const secondCodes=await signup("recoverysecond","second@giver.test",jar());
  const prefixedRecovery=await request("/api/auth/reset",{body:{login:"@RecoverySecond",recoveryCode:secondCodes[0],password:"CodeReplacement789"}});
  assert.equal(prefixedRecovery.status,historical?401:200);
  if(historical)assert.equal((await request("/api/auth/reset",{body:{login:"recoverysecond",recoveryCode:secondCodes[0],password:"CodeReplacement789"}})).status,200);
  assert.equal((await login("second@giver.test","CodeReplacement789",jar(),true)).status,200);
  // Released Beta6 sends the same JSON POST with Origin and no CSRF or
  // browser Fetch Metadata, then GET /api/me with the returned session cookie.
  // Test this wire contract directly, independent of Linux Foundation's
  // platform-specific URLSession cookie handling.
  const nativeCookies=jar();
  assert.equal((await login("RESET@GIVER.TEST",expectedPassword,nativeCookies,true)).status,200);
  assert.equal(json(await request("/api/me",{cookies:nativeCookies,native:true})).user.handle,"resetowner");
  assert.equal((await login("@resetowner",expectedPassword,nativeCookies,true)).status,historical?401:200);
  assert.equal((await login("resetowner",expectedPassword,nativeCookies,true)).status,200);
  assert.equal(json(await request("/api/me",{cookies:nativeCookies,native:true})).user.handle,"resetowner");
  console.log("Native Beta6 wire-compatible login and viewer API verified");
  // Optional diagnostic, using the exact released Swift transport compiled
  // on Linux; this is not a physical iPhone/Foundation validation.
  const executable=process.env.NATIVE_RESET_PROBE;
  if(executable){
    await new Promise((resolve,reject)=>{
      const native=spawn(executable,[],{env:{...process.env,GIVER_TEST_ORIGIN:base,GIVER_TEST_PASSWORD:expectedPassword,EXPECT_AUTH_BUG:historical?"1":"0"},stdio:["ignore","inherit","inherit"]});
      native.on("error",reject);native.on("exit",code=>code===0?resolve():reject(new Error("Exact Beta6 Linux transport diagnostic failed")));
    });
    console.log("Exact Beta6 Linux Swift diagnostic passed");
  }
  console.log(historical?"Release 34 reproduction passed: @handle rejected; DOM-only autofill update hashes earlier value; email and bare handle work with actual stored replacement.":"Candidate verification passed: exact submitted password, email/case/handle aliases, old sessions/codes invalidated, browser login and native Beta6 wire API contract.");
} catch(error) {
  console.error(error.message.replace(/#token=[^\s]+/g,"#token=[redacted]"));
  console.error(logs.split("\n").filter(line=>/error|failed|ready/i.test(line)&& !/token=|synthetic|@giver\.test/i.test(line)).slice(-20).join("\n"));
  process.exitCode=1;
} finally {
  if(browser)await browser.close();
  next.kill("SIGTERM");
  await Promise.race([new Promise(done=>next.once("exit",done)),sleep(2500)]);
  if(next.exitCode===null)next.kill("SIGKILL");
  await rm(dir,{recursive:true,force:true});
}
