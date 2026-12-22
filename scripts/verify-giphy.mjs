import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";

const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) {
  throw new Error("Run release checks only on an isolated local server.");
}
const handle = process.env.VERIFY_ADMIN_HANDLE ?? "releasecheck";

const cookies = new Map();

async function request(path, { method = "GET", body } = {}) {
  const headers = new Headers({ origin: base.origin, "sec-fetch-site": "same-origin" });
  if (cookies.size) headers.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
  if (body) headers.set("content-type", "application/json");
  if (method !== "GET" && method !== "HEAD") {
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

const ID = "Rjub7AIEIbXT0tzbr3";
const configured = process.env.VERIFY_GIPHY_CONFIGURED === "1";
assert.equal((await request("/api/giphy/config")).status, 401);
assert.equal((await request("/api/giphy/config?platform=ios")).status, 401);
await request("/api/me");
const signup = await request("/api/auth/signup", {
  method: "POST",
  body: { handle, displayName: "GIF Test", email: `${handle}@giver.test`, password: `${randomBytes(12).toString("base64url")}A1` },
});
assert.equal(signup.status, 200);
const config = await request("/api/giphy/config");
assert.equal(config.status, 200);
const webConfig = await config.json();
assert.deepEqual(Object.keys(webConfig), ["key"]);
assert.equal(Boolean(webConfig.key), configured);
const native = await request("/api/giphy/config?platform=ios");
assert.equal(native.status, 200);
assert.match(native.headers.get("cache-control"), /no-store/);
const nativeConfig = await native.json();
assert.deepEqual(Object.keys(nativeConfig).sort(), ["feedKey", "pickerKey"]);
const nativeConfigured = process.env.VERIFY_GIPHY_IOS_CONFIGURED === "1";
assert.equal(Boolean(nativeConfig.pickerKey), nativeConfigured);
assert.equal(Boolean(nativeConfig.feedKey), nativeConfigured);
if (nativeConfigured) {
  assert.ok(nativeConfig.pickerKey !== nativeConfig.feedKey, "The iOS sections must use distinct keys.");
  assert.ok(nativeConfig.pickerKey !== webConfig.key && nativeConfig.feedKey !== webConfig.key, "The iOS keys must differ from the web key.");
} else {
  assert.deepEqual(nativeConfig, { pickerKey: null, feedKey: null });
}
assert.match(config.headers.get("cache-control"), /no-store/);
const home = await request("/");
assert.equal(home.headers.get("content-security-policy").includes("https://api.giphy.com"), configured);
assert.equal((await request("/api/giphy/trending")).status, 404);
const post = (fields) => request("/api/posts", { method: "POST", body: fields });
assert.equal((await post({ giphyId: 9 })).status, 400);
const original = await post({ giphyId: ID });
if (!configured) {
  assert.equal(original.status, 503);
  assert.equal((await post({ body: "Text still works." })).status, 201);
} else {
  assert.equal(original.status, 201);
  const { post: gif } = await original.json();
  assert.equal(gif.giphyId, ID);
  assert.equal(gif.mediaId, null);
  const reply = await post({ giphyId: ID, replyToId: gif.id });
  assert.equal((await reply.json()).post.giphyId, ID);
  const quote = await post({ body: "Quoting a GIF", quoteOfId: gif.id });
  assert.equal((await quote.json()).post.quote.giphyId, ID);
  const media = await request(`/api/users/${handle}?tab=media`);
  assert.equal((await media.json()).posts.filter((p) => p.giphyId === ID).length, 2);
  const exported = await request("/api/export");
  assert.equal(exported.status, 200);
  assert.match(await exported.text(), new RegExp(ID));
  assert.equal((await request(`/api/posts/${gif.id}`, { method: "DELETE" })).status, 200);
}
console.log(`GIF attachments: ${configured ? "configured" : "unconfigured"} checks passed.`);
