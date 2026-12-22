// Run against a local test instance with a fresh data directory. Creates test accounts.
// Set ADMIN_HANDLES=testowner for the local test instance.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) throw new Error("Use a local test instance.");
const password = randomBytes(15).toString("hex") + "A!";
const safetyCookie = "nl_signup_safety";

async function request(jar, path, data) {
  const headers = new Headers({ "sec-fetch-site": "same-origin", origin: base.origin });
  if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
  if (data !== undefined) {
    headers.set("content-type", "application/json");
    headers.set("x-csrf-token", jar.get("nl_csrf") ?? "");
  }
  const response = await fetch(new URL(path, base), {
    headers,
    method: data === undefined ? "GET" : "POST",
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const cookies = response.headers.getSetCookie();
  for (const cookie of cookies) {
    const pair = cookie.slice(0, cookie.indexOf(";"));
    const split = pair.indexOf("=");
    if (/; Max-Age=0(?:;|$)/i.test(cookie)) jar.delete(pair.slice(0, split));
    else jar.set(pair.slice(0, split), pair.slice(split + 1));
  }
  return { status: response.status, data: await response.json(), cookies };
}

const signup = (jar, handle, email = `${handle}@giver.test`) =>
  request(jar, "/api/auth/signup", { handle, email, displayName: handle, password });
const login = (jar, handle) => request(jar, "/api/auth/login", { login: handle, password });

const owner = new Map();
const browser = new Map();
const other = new Map();
const legacyBrowser = new Map();
assert.equal((await request(browser, "/api/me")).status, 200);
assert.equal(browser.has(safetyCookie), false, "guest should not receive a safety cookie");
assert.equal((await signup(owner, "testowner")).status, 200);
assert.equal((await signup(browser, "memberone")).status, 200);
const sharedBrowserAccount = await signup(browser, "membertwo");
assert.equal(sharedBrowserAccount.status, 200);
const cookie = sharedBrowserAccount.cookies.find((c) => c.startsWith(safetyCookie + "="));
assert.match(cookie, /; httponly/i);
assert.match(cookie, /; samesite=strict/i);

assert.equal((await login(legacyBrowser, "memberone")).status, 200);
legacyBrowser.delete(safetyCookie); // Model a session already signed in before this change.
assert.equal((await request(legacyBrowser, "/api/me")).data.user.handle, "memberone");
assert.equal(legacyBrowser.has(safetyCookie), true);
assert.equal((await login(browser, "memberone")).status, 200);
assert.equal((await request(browser, "/api/auth/logout", {})).status, 200);
assert.equal(browser.has(safetyCookie), true, "logging out should not clear the safety cookie");

const suspend = (suspended) => request(owner, "/api/admin/suspend", { handle: "memberone", suspended });
assert.equal((await suspend(true)).status, 200);
assert.equal((await request(legacyBrowser, "/api/me")).data.user, null, "session revoked");
assert.equal((await login(browser, "memberone")).status, 403, "suspended account cannot log in");
assert.equal((await signup(browser, "newfromsame")).status, 403, "fresh handle and email still restricted");
assert.equal((await signup(legacyBrowser, "legacynew")).status, 403, "existing signed-in browser restricted");
assert.equal((await signup(other, "mayjoin")).status, 200, "another browser on the same IP is not blocked");
assert.equal((await login(browser, "membertwo")).status, 200, "other existing accounts are not suspended");
assert.equal((await signup(browser, "stillblocked")).status, 403, "another sign-in does not clear the link");

assert.equal((await suspend(false)).status, 200);
assert.equal((await signup(browser, "newfromsame")).status, 200, "reinstatement lifts the signup restriction");
console.log("Signup safety checks passed.");
