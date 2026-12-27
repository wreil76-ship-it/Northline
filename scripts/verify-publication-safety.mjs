import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// Isolated local instance only. No production posts, messages, or reports.
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const url = new URL(BASE);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.protocol, "http:");
const stamp = randomBytes(5).toString("hex");
const cookies = new Map();
async function request(path, payload) {
  const headers = new Headers({ origin: BASE, "sec-fetch-site": "same-origin" });
  if (cookies.size) headers.set("cookie", [...cookies].map(([k, v]) => k + "=" + v).join("; "));
  if (payload !== undefined) {
    headers.set("content-type", "application/json");
    headers.set("x-csrf-token", decodeURIComponent(cookies.get("nl_csrf") ?? ""));
  }
  const response = await fetch(BASE + path, {
    method: payload === undefined ? "GET" : "POST",
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  for (const raw of response.headers.getSetCookie()) {
    const keyValue = raw.split(";")[0], eq = keyValue.indexOf("=");
    if (eq > 0) cookies.set(keyValue.slice(0, eq), keyValue.slice(eq + 1));
  }
  return { status: response.status, data: await response.json() };
}
assert.equal((await request("/api/me")).status, 200);
const handle = "filter" + stamp;
assert.equal((await request("/api/auth/signup", {
  handle, displayName: "Synthetic QA", email: handle + "@example.invalid", password: randomBytes(16).toString("base64url") + "Aa1",
})).status, 200);
assert.equal((await request("/api/me")).status, 200);
const parent = await request("/api/posts", { body: "Benign QA parent " + stamp });
assert.equal(parent.status, 201);
const cases = [
  ["I will kill you.", {}],
  ["@someone I'll shoot you.", { replyToId: parent.data.post.id }],
  ["I am going to stab @someone.", { quoteOfId: parent.data.post.id }],
  ["Send me sexual images of a child.", {}],
  ["I will k\u200Bill you.", { confirmPii: true }],
];
for (const [body, extra] of cases) {
  const result = await request("/api/posts", { body, ...extra });
  assert.equal(result.status, 422, "objectionable test case should fail before publishing");
  assert.match(result.data.error, /cannot be published/);
}

// Regression: a Substack public article ID is not personal information,
// but SIN-like digits elsewhere (even in URL parameters) still warn.
const articleUrl = "https://substack.com/home/post/p-223849760";
const piiCases = [
  ["Charity hockey on March 21, 2027. " + articleUrl, []],
  ["Read (" + articleUrl + ").", []],
  [articleUrl + "?utm_medium=web", []],
  [articleUrl + "?private=000000000", ["sin"]],
  [articleUrl + "#000000000", ["sin"]],
  [articleUrl + " 000-000-000", ["sin"]],
  ["000000000", ["sin"]],
  ["https://substack.com.evil.test/home/post/p-223849760", ["sin"]],
  ["https://example.test/?ref=" + articleUrl, ["sin"]],
  ["https://substack.com/home/post/p-223849760-extra", ["sin"]],
  ["https://substack.com/home/post/p-223849760.extra", ["sin"]],
  [articleUrl + " Phone 555-010-1234", ["phone"]],
  [articleUrl + " Meet at 123 Example Street", ["address"]],
];
for (const [body, flags] of piiCases) {
  const result = await request("/api/pii", { body });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.flags, flags, body);
}

const allowed = [
  "Charity game supporting SACE on March 21, 2027. Free to attend. " + articleUrl,
  "The victim testified that someone said \"I will kill you.\"",
  "I will kill the lights before heading home.",
  "Prevent abuse and report sexual exploitation; survivors deserve support.",
];
for (const body of allowed) {
  const result = await request("/api/posts", { body });
  assert.equal(result.status, 201, "legitimate discussion should remain available");
}
const feed = await request("/api/feed?tab=latest");
assert.equal(feed.status, 200);
for (const [body] of cases) assert(!feed.data.posts.some(p => p.body === body), "rejected text reached the feed");
console.log("verify-publication-safety: rejected original/reply/quote and bypass; benign discussion preserved");
