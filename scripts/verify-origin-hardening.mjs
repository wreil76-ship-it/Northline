import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname), "Local synthetic testing only");
const invalid = { login: "synthetic-unknown", password: "synthetic-test-password1" };
async function login(origin, site) {
  const headers = { "content-type": "application/json" };
  if (origin !== undefined) headers.origin = origin;
  if (site !== undefined) headers["sec-fetch-site"] = site;
  return fetch(new URL("/api/auth/login", base), { method:"POST", headers, body:JSON.stringify(invalid) });
}
assert.equal((await login("https://unrelated.example.invalid")).status, 403, "foreign Origin cannot bypass without Fetch Metadata");
assert.equal((await login("https://unrelated.example.invalid", "same-origin")).status, 403);
assert.equal((await login(base.origin, "cross-site")).status, 403);
assert.equal((await login("null")).status, 403);
assert.equal((await login()).status, 403);
assert.equal((await login(base.origin)).status, 401, "native clients without Fetch Metadata still use normal authentication");
const jar = new Map();
async function send(path, method, body) {
  const headers = { origin: base.origin, "content-type":"application/json", cookie:[...jar].map(([k,v])=>k+"="+v).join("; ") };
  if (jar.has("nl_csrf")) headers["x-csrf-token"] = jar.get("nl_csrf");
  const response = await fetch(new URL(path, base), { method, headers, body:body ? JSON.stringify(body):undefined });
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(";")[0]; const split = pair.indexOf("="); jar.set(pair.slice(0,split), pair.slice(split+1));
  }
  return response;
}
const handle = "origin" + randomBytes(4).toString("hex");
const password = "LocalSynthetic" + randomBytes(8).toString("hex") + "1";
const signup = await send("/api/auth/signup","POST",{handle,displayName:"Local Origins",email:handle+"@example.test",password});
assert.equal(signup.status,200);
assert.equal((await send("/api/posts","POST",{body:"Local synthetic post"})).status,201);
assert.equal((await send("/api/auth/logout","POST",{})).status,200);
assert.equal((await fetch(new URL("/api/feed",base),{headers:{cookie:"nl_session=%ZZ"}})).status,401,"Malformed cookies fail closed");
console.log("Strict origin validation: rejected foreign/missing origins; native signup, post, logout and malformed-cookie handling passed.");
