import { randomBytes } from "node:crypto";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const PASSWORD = process.env.VERIFY_PASSWORD || `${randomBytes(9).toString("base64url")}A1`;

function jar() {
  const cookies = new Map();
  return {
    store(response) {
      const raw = response.headers.getSetCookie?.() ?? [];
      for (const entry of raw) {
        const [pair] = entry.split(";");
        const eq = pair.indexOf("=");
        if (eq > 0) cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    },
    header() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    csrf() {
      return decodeURIComponent(cookies.get("nl_csrf") ?? "");
    },
  };
}

async function request(session, path, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("origin", BASE);
  headers.set("sec-fetch-site", "same-origin");
  if (session.header()) headers.set("cookie", session.header());
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") headers.set("x-csrf-token", session.csrf());
  const response = await fetch(BASE + path, { ...init, headers });
  session.store(response);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function ready(session) {
  const me = await request(session, "/api/me");
  if (me.status !== 200) throw new Error("Could not start a session");
}

async function signup(handle) {
  const session = jar();
  await ready(session);
  const result = await request(session, "/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      handle,
      displayName: handle,
      email: `${handle}@giver.test`,
      password: PASSWORD,
      location: "Lisbon",
    }),
  });
  if (result.status !== 200) throw new Error(`signup ${handle} failed: ${JSON.stringify(result.data)}`);
  await ready(session);
  return session;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function findPost(posts, id) {
  return (posts ?? []).find((post) => post.id === id);
}

const stamp = Date.now().toString(36);
const alice = `alice${stamp}`.slice(0, 20);
const bob = `bob${stamp}`.slice(0, 20);
const carol = `carol${stamp}`.slice(0, 20);
const secret = `secret-quote-${stamp}`;
const tag = `hidetag${stamp}`.slice(0, 20);

const phase = process.argv[2] ?? "all";

if (phase === "mutate") {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(".pglite");
  const target = process.env.SUSPEND_HANDLE;
  const hideAuthor = process.env.HIDE_HANDLE;
  if (!target || !hideAuthor) throw new Error("SUSPEND_HANDLE and HIDE_HANDLE are required");
  await db.query("update users set suspended = true where handle = $1", [target]);
  await db.query("update posts set hidden = true where author_id = (select id from users where handle = $1)", [hideAuthor]);
  await db.close();
  console.log("mutate: suspended and hidden test accounts");
  process.exit(0);
}

const aliceSession = await signup(alice);
const bobSession = await signup(bob);
const carolSession = await signup(carol);

const alicePost = await request(aliceSession, "/api/posts", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ body: `${secret} #${tag}` }),
});
assert(alicePost.status === 201, `alice post failed: ${JSON.stringify(alicePost.data)}`);
const alicePostId = alicePost.data.post.id;

const bobQuote = await request(bobSession, "/api/posts", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ body: `quoting ${stamp}`, quoteOfId: alicePostId }),
});
assert(bobQuote.status === 201, `bob quote failed: ${JSON.stringify(bobQuote.data)}`);
const quotePostId = bobQuote.data.post.id;
assert(bobQuote.data.post.quote?.body === `${secret} #${tag}`, "bob should see the quoted text");

const locked = await request(aliceSession, "/api/me", {
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ visibility: "approved" }),
});
assert(locked.status === 200, "alice could not lock the account");

const carolFeed = await request(carolSession, "/api/feed?tab=latest&province=ALL");
const carolQuote = findPost(carolFeed.data.posts, quotePostId);
assert(carolQuote, "carol should still see bob's quoting post");
assert(carolQuote.quote?.unavailable === true, "restricted quote should be marked unavailable");
assert(carolQuote.quote?.body === "Quoted post unavailable.", "restricted quote leaked text");
assert(!carolQuote.quote?.authorHandle, "restricted quote leaked the author handle");
assert(!JSON.stringify(carolQuote).includes(secret), "restricted quote leaked secret text in the payload");

const carolThread = await request(carolSession, `/api/posts/${quotePostId}`);
assert(carolThread.status === 200, "carol should open bob's quoting post");
assert(carolThread.data.post.quote?.body === "Quoted post unavailable.", "thread leaked restricted quote text");

const hiddenReport = await request(carolSession, "/api/reports", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ targetType: "post", postId: alicePostId, category: "spam", details: "probe" }),
});
assert(hiddenReport.status === 404, `private post report should 404, got ${hiddenReport.status}`);
assert(hiddenReport.data.error === "Post not found.", "private post report leaked a different error");

const missingReport = await request(carolSession, "/api/reports", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    targetType: "post",
    postId: "00000000-0000-4000-8000-000000000000",
    category: "spam",
    details: "probe",
  }),
});
assert(missingReport.status === 404 && missingReport.data.error === "Post not found.", "missing post report should look the same");

const profileReport = await request(carolSession, "/api/reports", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ targetType: "profile", handle: alice, category: "spam", details: "probe" }),
});
assert(profileReport.status === 404 && profileReport.data.error === "Account not found.", "private profile report should 404");

await request(aliceSession, "/api/me", {
  method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ visibility: "public" }),
});
await request(carolSession, `/api/users/${alice}/relate`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ action: "block" }),
});
const blockedThread = await request(carolSession, `/api/posts/${quotePostId}`);
assert(blockedThread.data.post.quote?.body === "Quoted post unavailable.", "blocked quote leaked text");
const blockedReport = await request(carolSession, "/api/reports", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ targetType: "post", postId: alicePostId, category: "spam", details: "probe" }),
});
assert(blockedReport.status === 404, "blocked post report should 404");

const oversized = Buffer.alloc(4 * 1024 * 1024 + 80 * 1024, 1);
const oversizedUpload = await request(carolSession, "/api/media", {
  method: "POST",
  headers: { "content-type": "multipart/form-data; boundary=northline" },
  body: oversized,
});
assert(oversizedUpload.status === 413, `oversized upload should 413, got ${oversizedUpload.status}`);

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const form = new FormData();
form.set("file", new Blob([png], { type: "image/png" }), "pixel.png");
const okUpload = await request(carolSession, "/api/media", { method: "POST", body: form });
assert(okUpload.status === 201, `small upload should succeed, got ${okUpload.status} ${JSON.stringify(okUpload.data)}`);

console.log(
  JSON.stringify({
    alice,
    bob,
    carol,
    alicePostId,
    quotePostId,
    secret,
    tag,
    password: PASSWORD,
  }),
);
console.log("verify-security: quote, report, and upload checks passed");
