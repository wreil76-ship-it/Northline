import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) {
  throw new Error("Run this fixture against an isolated loopback Giv'er instance.");
}

function client() {
  const cookies = new Map();
  return async (path, method = "GET", body) => {
    const headers = {
      origin: base.origin,
      "sec-fetch-site": "same-origin",
      cookie: [...cookies.entries()].map(([key, value]) => `${key}=${value}`).join("; "),
      "x-csrf-token": decodeURIComponent(cookies.get("nl_csrf") ?? ""),
      "content-type": "application/json",
    };
    const response = await fetch(new URL(path, base), { method, headers, body: JSON.stringify(body) });
    for (const value of response.headers.getSetCookie()) {
      const pair = value.split(";", 1)[0];
      const split = pair.indexOf("=");
      cookies.set(pair.slice(0, split), pair.slice(split + 1));
    }
    return { status: response.status, data: await response.json() };
  };
}

async function signup(letter) {
  const request = client();
  const handle = `react${letter}${randomBytes(5).toString("hex")}`;
  assert.equal((await request("/api/me")).status, 200);
  assert.equal((await request("/api/auth/signup", "POST", {
    handle,
    displayName: `Reaction Tester ${letter}`,
    email: `${handle}@giver.test`,
    password: `${randomBytes(10).toString("hex")}Ab9!`,
  })).status, 200);
  return request;
}

const author = await signup("a");
const reader = await signup("b");
const other = await signup("c");
const created = await author("/api/posts", "POST", { body: "Checking reactions." });
assert.equal(created.status, 201);
const thread = `/api/posts/${created.data.post.id}`;
const react = `${thread}/react`;
const set = (request, reaction) => request(react, "POST", { action: "reaction", reaction });

const signedOut = client();
assert.equal((await signedOut("/api/me")).status, 200);
assert.equal((await set(signedOut, "like")).status, 401);
const legacy = await reader(react, "POST", { action: "like" });
assert.equal(legacy.status, 200);
assert.equal(legacy.data.post.reaction, "like");
assert.deepEqual(legacy.data.post.reactionCounts, { like: 1 });
assert.equal((await set(reader, "unlisted")).status, 400);
const loved = await set(reader, "love");
assert.equal(loved.data.post.likeCount, 1);
assert.equal(loved.data.post.reaction, "love");
assert.deepEqual(loved.data.post.reactionCounts, { love: 1 });
assert.equal((await set(reader, "love")).data.post.likeCount, 1, "retry must not toggle or duplicate");
const joined = await set(other, "cheer");
assert.equal(joined.data.post.likeCount, 2);
assert.deepEqual(joined.data.post.reactionCounts, { love: 1, cheer: 1 });
const viewed = (await author(thread)).data.post;
assert.equal(viewed.reaction, null);
assert.deepEqual(viewed.reactionCounts, { love: 1, cheer: 1 });
assert.equal((await reader("/api/export")).data.likes[0].reaction, "love");
assert.equal((await set(reader, null)).data.active, false);
assert.deepEqual((await set(reader, null)).data.post.reactionCounts, { cheer: 1 });
assert.equal((await reader(react, "POST", { action: "boost" })).data.post.boostCount, 1);
assert.equal((await reader(react, "POST", { action: "bookmark" })).data.post.bookmarked, true);

assert.equal((await author("/api/me", "PATCH", { visibility: "approved" })).status, 200);
assert.equal((await set(reader, "like")).status, 404);
assert.equal((await author(thread, "DELETE")).status, 200);
assert.equal((await set(author, "like")).status, 404);
console.log("Verified reaction selection, change, removal, stable counts, export, visibility, and legacy controls.");
