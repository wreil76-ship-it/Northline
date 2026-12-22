import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (base.hostname !== "127.0.0.1") throw new Error("Use an isolated local Giv’er database.");
const label = randomBytes(4).toString("hex");
async function call(jar, path, method = "GET", body, expected = 200, csrf = true) {
  const headers = { origin: base.origin, "sec-fetch-site": "same-origin", cookie: [...jar].map(pair => pair.join("=")).join("; ") };
  if (method !== "GET" && csrf && jar.has("nl_csrf")) headers["x-csrf-token"] = jar.get("nl_csrf");
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(new URL(path, base), { method, headers, body: body && JSON.stringify(body) });
  for (const c of response.headers.getSetCookie()) {
    const pair = c.split(";")[0], i = pair.indexOf("=");
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
  const data = await response.json();
  assert.equal(response.status, expected, JSON.stringify(data));
  return data;
}
async function signup(prefix) {
  const handle = prefix + label, jar = new Map();
  const data = await call(jar, "/api/auth/signup", "POST", {
    handle, displayName: handle, email: handle + "@giver.test", password: "Local-test-7b!"
  });
  return { handle, jar, id: data.user.id };
}
const own = await signup("own"), other = await signup("peer");
const created = (await call(own.jar, "/api/posts", "POST", { body: "Deletion marker " + label }, 201)).post;
assert.equal(created.author.id, own.id);
const path = "/api/posts/" + created.id;
assert.equal((await call(other.jar, path)).post.body, created.body);
await call(other.jar, path, "DELETE", undefined, 404);
await call(own.jar, path, "DELETE", undefined, 403, false);
assert.equal((await call(other.jar, path)).post.body, created.body);
await call(other.jar, path + "/react", "POST", { action: "bookmark" });
const quote = (await call(other.jar, "/api/posts", "POST", { body: "Quote", quoteOfId: created.id }, 201)).post;
const reply = (await call(other.jar, "/api/posts", "POST", { body: "Reply", replyToId: created.id }, 201)).post;
await call(own.jar, path, "DELETE");
await call(other.jar, path, "GET", undefined, 404);
const tombstone = (await call(own.jar, path)).post;
assert.equal(tombstone.removed, true);
assert.equal(tombstone.body, "");
assert.equal(tombstone.mediaId, null);
assert.equal(tombstone.giphyId, null);
for (const actor of [own, other]) {
  for (const surface of ["/api/feed?tab=latest", "/api/feed?tab=following", "/api/search?q=" + label, "/api/bookmarks", "/api/users/" + own.handle]) {
    assert(!(await call(actor.jar, surface)).posts.some(p => p.id === created.id), surface);
  }
}
assert.equal((await call(other.jar, "/api/posts/" + quote.id)).post.quote.unavailable, true);
assert.equal((await call(other.jar, "/api/posts/" + reply.id)).parent, null);
await call(other.jar, "/api/posts", "POST", { body: "Late reply", replyToId: created.id }, 404);
await call(own.jar, path, "DELETE", undefined, 404);
const second = (await call(own.jar, "/api/posts", "POST", { body: "Own reply", replyToId: quote.id }, 201)).post;
await call(own.jar, "/api/posts/" + second.id, "DELETE");
assert(!(await call(own.jar, "/api/posts/" + quote.id)).replies.some(p => p.id === second.id));
console.log("Post deletion passed: author only, CSRF, hidden feeds/search/bookmarks/profile, quote redaction, thread and repeat deletion.");
