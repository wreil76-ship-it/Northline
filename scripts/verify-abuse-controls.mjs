import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(BASE).hostname)) {
  throw new Error("Use an isolated local test server, never real members or production.");
}
const stamp = Date.now().toString(36);
const password = `${randomBytes(12).toString("base64url")}A1`;

function session() {
  const cookies = new Map();
  return {
    store(response) {
      for (const entry of response.headers.getSetCookie?.() ?? []) {
        const [pair] = entry.split(";");
        const eq = pair.indexOf("=");
        if (eq > 0) cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    },
    headers() {
      return { cookie: [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; "),
        "x-csrf-token": decodeURIComponent(cookies.get("nl_csrf") ?? "") };
    },
  };
}
async function call(s, path, method = "GET", body) {
  const res = await fetch(BASE + path, {
    method, headers: { ...s.headers(), origin: BASE, "sec-fetch-site": "same-origin",
      "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  s.store(res);
  return { status: res.status, body: await res.json(), retry: res.headers.get("retry-after") };
}
async function signup(prefix) {
  const handle = `${prefix}${stamp}`.slice(0, 20);
  const s = session();
  const result = await call(s, "/api/auth/signup", "POST", {
    handle, displayName: handle, email: `${handle}@giver.test`, password,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return { s, handle };
}
function assertLimited(result, maxSeconds) {
  assert.equal(result.status, 429, JSON.stringify(result.body));
  const retry = Number(result.retry);
  assert.ok(Number.isInteger(retry) && retry > 0 && retry <= maxSeconds, `Invalid Retry-After: ${result.retry}`);
  assert.equal(result.body.retryAfter, retry);
}
function assertCap(results, pass, total, seconds) {
  assert.equal(results.length, total);
  assert.equal(results.filter((r) => r.status === 201).length, pass,
    JSON.stringify(results.map((r) => r.status)));
  for (const denied of results.filter((r) => r.status !== 201)) assertLimited(denied, seconds);
}

const alice = await signup("abusea");
const bob = await signup("abuseb");
const carol = await signup("abusec");

const first = await call(bob.s, "/api/posts", "POST", { body: "A normal welcome post." });
assert.equal(first.status, 201);
const post = first.body.post.id;
assert.equal((await call(bob.s, "/api/me", "PATCH", { dmPolicy: "everyone" })).status, 200);

// Simultaneous requests must not exceed the same rolling-window allowance.
const posts = await Promise.all(Array.from({ length: 16 }, (_, n) =>
  call(alice.s, "/api/posts", "POST", { body: `Welcome post ${n}` })));
assertCap(posts, 10, 16, 60);
assert.equal((await call(carol.s, "/api/posts", "POST", { body: "Other member still free to post." })).status, 201);

const messages = await Promise.all(Array.from({ length: 16 }, (_, n) =>
  call(alice.s, `/api/messages/${bob.handle}`, "POST", { body: `Hello ${n}` })));
assertCap(messages, 12, 16, 60);

// Four follow requests to one account per rolling hour, even with unfollow
// between them. Another member remains reachable, and undo/block never wait.
const relation = `/api/users/${bob.handle}/relate`;
for (let i = 0; i < 4; i++) {
  assert.equal((await call(alice.s, relation, "POST", { action: "follow" })).status, 200);
  assert.equal((await call(alice.s, relation, "POST", { action: "unfollow" })).status, 200);
}
assertLimited(await call(alice.s, relation, "POST", { action: "follow" }), 3600);
assert.equal((await call(alice.s, `/api/users/${carol.handle}/relate`, "POST", { action: "follow" })).status, 200);

// Explicit reaction API avoids toggling races while measuring the same-target
// abuse guard. Removal and private bookmarking remain available.
const react = `/api/posts/${post}/react`;
assert.equal((await call(alice.s, react, "POST", { action: "boost" })).status, 200);
for (let i = 0; i < 7; i++) assert.equal((await call(alice.s, react, "POST", { action: "reaction", reaction: "like" })).status, 200);
assertLimited(await call(alice.s, react, "POST", { action: "reaction", reaction: "like" }), 60);
const unboost = await call(alice.s, react, "POST", { action: "boost" });
assert.equal(unboost.status, 200);
assert.equal(unboost.body.active, false);
assertLimited(await call(alice.s, react, "POST", { action: "boost" }), 60);
const unlike = await call(alice.s, react, "POST", { action: "like" });
assert.equal(unlike.status, 200);
assert.equal(unlike.body.active, false);
assertLimited(await call(alice.s, react, "POST", { action: "like" }), 60);
assert.equal((await call(alice.s, react, "POST", { action: "reaction", reaction: null })).status, 200);
assert.equal((await call(alice.s, react, "POST", { action: "bookmark" })).status, 200);
assert.equal((await call(alice.s, relation, "POST", { action: "block" })).status, 200);
assert.equal((await call(alice.s, relation, "POST", { action: "unblock" })).status, 200);
const mentionSpam = await call(carol.s, "/api/posts", "POST", {
  body: Array.from({ length: 11 }, (_, n) => `@member${n}`).join(" "),
});
assert.equal(mentionSpam.status, 400);
assert.match(mentionSpam.body.error, /mention no more than 10/);
console.log("verify-abuse-controls: concurrent limits, retries, independent accounts, cooldowns and safety undo passed");
