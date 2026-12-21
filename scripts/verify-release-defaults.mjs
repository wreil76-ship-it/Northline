import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";

const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) {
  throw new Error("Run release checks only on an isolated local server.");
}
const handle = process.env.VERIFY_ADMIN_HANDLE ?? "releasecheck";
const expectAdmin = process.env.VERIFY_EXPECT_ADMIN === "1";
const cookies = new Map();

async function request(path, { method = "GET", body } = {}) {
  const headers = new Headers({ origin: base.origin, "sec-fetch-site": "same-origin" });
  if (cookies.size) headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
  if (body) {
    headers.set("content-type", "application/json");
    headers.set("x-csrf-token", decodeURIComponent(cookies.get("nl_csrf") ?? ""));
  }
  const response = await fetch(new URL(path, base), { method, headers, body: body && JSON.stringify(body) });
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(";", 1)[0];
    const start = pair.indexOf("=");
    if (start > 0) cookies.set(pair.slice(0, start), pair.slice(start + 1));
  }
  return response;
}

assert.equal((await request("/api/health")).status, 200);
assert.equal((await request("/api/me")).status, 200);
assert.equal((await request("/api/auth/signup", {
  method: "POST",
  body: { handle, displayName: "Release Check", email: `${handle}@giver.test`, password: `${randomBytes(12).toString("base64url")}A1` },
})).status, 200);
const me = await (await request("/api/me")).json();
assert.equal(Boolean(me.user?.isAdmin), expectAdmin);
assert.equal((await request("/admin")).status, expectAdmin ? 200 : 403);
const gifs = await request("/api/giphy/trending");
assert.equal(gifs.status, 200);
assert.equal((await gifs.json()).configured, false);
console.log(`Production admin ${expectAdmin ? "explicitly allowed" : "disabled by default"}; GIF integration remains off.`);
