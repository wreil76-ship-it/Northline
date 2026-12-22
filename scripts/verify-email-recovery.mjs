// Starts its own isolated local dev server and intercepts every Resend request.
// Never run this against Fly or a real member account. No credentials or mail leave the process.
import { strict as assert } from "node:assert";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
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
async function request(path, { body, method = body ? "POST" : "GET", cookies = jar(), origin = base } = {}) {
  const headers = new Headers({ origin, "sec-fetch-site": origin === base ? "same-origin" : "cross-site" });
  if (cookies.size) headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
  if (body) headers.set("content-type", "application/json");
  if (method !== "GET") headers.set("x-csrf-token", decodeURIComponent(cookies.get("nl_csrf") ?? ""));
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
try {
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(base + "/api/health")).ok) break; } catch {}
    if (i === 119) throw Error("Isolated dev server did not start");
    await sleep(250);
  }
  const page = await request("/reset-password");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("cache-control"), /no-store/);
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.match(page.headers.get("x-robots-tag"), /noindex/);
  const availability = await request("/api/auth/forgot");
  if (process.env.VERIFY_EMAIL_RECOVERY_DISABLED === "1") {
    assert.equal(json(availability).available, false);
    assert.equal((await request("/api/auth/forgot", { body: { email: "nobody@giver.test" } })).status, 503);
    assert.equal((await messages()).length, 0);
    console.log("Email recovery disabled: no mail, no account lookup; fallback available.");
  } else {
    assert.equal(json(availability).available, true);
    const cookies = jar(), email = "reset@giver.test";
    const codes = await signup("resetowner", email, cookies);
    assert.equal((await request("/api/auth/forgot", { body: { email }, origin: "https://evil.example" })).status, 403);
    const unknown = await request("/api/auth/forgot", { body: { email: "unknown@giver.test" } });
    const known = await request("/api/auth/forgot", { body: { email, to: "attacker@giver.test", origin: "https://evil.example" } });
    assert.equal(known.status, 200); assert.deepEqual(json(known), json(unknown));
    assert.match(known.headers.get("cache-control"), /no-store/);
    const mail = await waitMail(1);
    assert.deepEqual(mail.to, [email]);
    assert.match(mail.subject, /Reset/);
    const url = new URL(mail.text.match(/https:\/\/[^\s]+/)[0]);
    assert.equal(url.origin, "https://joingiver.ca");
    assert.equal(url.pathname, "/reset-password");
    assert.equal(url.search, "");
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    await request("/api/auth/forgot", { body: { email } }); // cooldown, no second mail
    await sleep(300);
    assert.equal((await messages()).length, 1);
    assert.equal((await reset(token.slice(0, -1) + (token.endsWith("a") ? "b" : "a"))).status, 401);
    assert.equal((await reset(token, "too-short")).status, 400);
    assert.equal((await request("/api/auth/reset", { body: { token, password: "Replacement456" }, origin: "https://evil.example" })).status, 403);
    const attempts = await Promise.all([reset(token), reset(token)]);
    assert.deepEqual(attempts.map((result) => result.status).sort(), [200, 401]);
    assert.equal((await reset(token)).status, 401);
    assert.equal(json(await request("/api/me", { cookies })).user, null);
    assert.equal((await request("/api/auth/login", { body: { login: email, password: "OriginalTest123" } })).status, 401);
    assert.equal((await request("/api/auth/login", { body: { login: email, password: "Replacement456" }, cookies })).status, 200);
    assert.equal(json(await request("/api/recovery-codes", { cookies })).unused, 0);
    assert.equal((await request("/api/auth/reset", { body: { login: email, recoveryCode: codes[0], password: "Another456" } })).status, 401);
    const regenerated = await request("/api/recovery-codes", { body: { password: "Replacement456" }, cookies });
    assert.equal(regenerated.status, 200);
    assert.equal(json(regenerated).unused, 8);
    const failedEmail = "failed@giver.test";
    await signup("failedmail", failedEmail, jar());
    const failed = await request("/api/auth/forgot", { body: { email: failedEmail } });
    assert.deepEqual(json(failed), json(known));
    const failedMail = await waitMail(2);
    const failedToken = new URLSearchParams(new URL(failedMail.text.match(/https:\/\/[^\s]+/)[0]).hash.slice(1)).get("token");
    await sleep(300); assert.equal((await reset(failedToken)).status, 401);
    console.log("Email recovery passed: local mock only; canonical fragment link, generic responses, abuse cooldown, atomic replay protection, password/session/code invalidation, new login, provider failure and no cross-origin reset.");
  }
} catch (error) {
  // Never print message bodies or codes. Report only the test error and generic server status.
  console.error(error.message);
  console.error(logs.split("\n").filter((line) => /error|failed|ready/i.test(line) && !/token=|synthetic|@giver\.test/i.test(line)).slice(-20).join("\n"));
  process.exitCode = 1;
} finally {
  next.kill("SIGTERM");
  await Promise.race([new Promise((done) => next.once("exit", done)), sleep(2500)]);
  if (next.exitCode === null) next.kill("SIGKILL");
  await rm(dir, { recursive: true, force: true });
}
