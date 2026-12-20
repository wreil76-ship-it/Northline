const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const state = JSON.parse(process.env.VERIFY_STATE ?? "{}");
const PASSWORD = process.env.VERIFY_PASSWORD || state.password;
if (!PASSWORD) throw new Error("VERIFY_PASSWORD or state.password is required");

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
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

async function login(handle) {
  const session = jar();
  await request(session, "/api/me");
  const result = await request(session, "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ login: handle, password: PASSWORD }),
  });
  if (result.status !== 200) throw new Error(`login ${handle} failed`);
  await request(session, "/api/me");
  return session;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const carol = await login(state.carol);
const feed = await request(carol, "/api/feed?tab=latest&province=ALL");
assert(!JSON.stringify(feed.data).includes(state.secret), "suspended post text still appears in the feed");
assert(!(feed.data.posts ?? []).some((post) => post.id === state.alicePostId), "suspended post still appears in the feed");

const search = await request(carol, `/api/search?q=${encodeURIComponent(state.secret)}`);
assert((search.data.posts ?? []).length === 0, "suspended post still appears in search");

const trending = await request(carol, "/api/trending");
assert(!(trending.data.tags ?? []).some((item) => item.tag === state.tag), "suspended hashtag still appears in trending");

const profile = await request(carol, `/api/users/${state.alice}`);
assert(profile.status === 404, "suspended profile should be hidden");

const thread = await request(carol, `/api/posts/${state.alicePostId}`);
assert(thread.status === 404, "suspended post thread should be hidden");

const quoteThread = await request(carol, `/api/posts/${state.quotePostId}`);
assert(quoteThread.status === 200, "quoting post should remain visible");
assert(quoteThread.data.post.quote?.body === "Quoted post unavailable.", "quote of suspended post leaked text");

const report = await request(carol, "/api/reports", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ targetType: "post", postId: state.alicePostId, category: "spam", details: "probe" }),
});
assert(report.status === 404 && report.data.error === "Post not found.", "report on suspended post should 404");

console.log("verify-security: suspended and hidden checks passed");
