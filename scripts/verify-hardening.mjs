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

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function signup(handle, email = `${handle}@giver.test`) {
  const session = jar();
  await request(session, "/api/me");
  const result = await request(session, "/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      handle,
      displayName: handle,
      email,
      password: PASSWORD,
    }),
  });
  if (result.status !== 200) throw new Error(`signup ${handle} failed: ${JSON.stringify(result.data)}`);
  await request(session, "/api/me");
  return session;
}

const phase = process.argv[2] ?? "caps";
const stamp = Date.now().toString(36);

if (phase === "mutate-sessions") {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(".pglite");
  const idleHandle = process.env.IDLE_HANDLE;
  const agedHandle = process.env.AGED_HANDLE;
  if (!idleHandle || !agedHandle) throw new Error("IDLE_HANDLE and AGED_HANDLE are required");
  await db.query(
    `update sessions set last_seen_at = now() - interval '8 days'
     where user_id = (select id from users where handle = $1)`,
    [idleHandle],
  );
  await db.query(
    `update sessions set created_at = now() - interval '31 days'
     where user_id = (select id from users where handle = $1)`,
    [agedHandle],
  );
  await db.close();
  console.log("mutate-sessions: aged and idle sessions updated");
  process.exit(0);
}

if (phase === "insert-local-email") {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(".pglite");
  await db.query(
    `insert into users (handle, display_name, email, password_hash)
     values ($1, 'Local Keep', $2, 'x')
     on conflict (handle) do nothing`,
    [`keep${stamp}`.slice(0, 20), `keep${stamp}@northline.local`],
  );
  await db.close();
  console.log("insert-local-email: kept account inserted");
  process.exit(0);
}

if (phase === "check-local-email") {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(".pglite");
  const rows = await db.query("select count(*)::int as n from users where email like '%@northline.local'");
  await db.close();
  assert(rows.rows[0].n >= 1, "startup deleted a real @northline.local account");
  console.log("check-local-email: account survived startup");
  process.exit(0);
}

if (phase === "check-sessions") {
  async function login(handle) {
    const session = jar();
    await request(session, "/api/me");
    const result = await request(session, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ login: handle, password: PASSWORD }),
    });
    return { session, result };
  }

  const idle = process.env.IDLE_HANDLE;
  const aged = process.env.AGED_HANDLE;
  const active = process.env.ACTIVE_HANDLE;
  if (!idle || !aged || !active) throw new Error("session handles required");

  const idleLogin = jar();
  await request(idleLogin, "/api/me");
  // Reuse existing cookies is hard after restart; log in again would create a new session.
  // Instead, the mutate step keeps the old cookie unusable only if we stored it.
  // We check by logging in? That would create a fresh session.
  // The check script receives cookies via env is awkward.
  // Use /api/me with cookies saved in VERIFY_COOKIES_* env vars.
  async function meWithCookie(cookie) {
    const response = await fetch(BASE + "/api/me", { headers: { cookie } });
    return response.json();
  }
  const idleMe = await meWithCookie(process.env.IDLE_COOKIE ?? "");
  const agedMe = await meWithCookie(process.env.AGED_COOKIE ?? "");
  const activeMe = await meWithCookie(process.env.ACTIVE_COOKIE ?? "");
  assert(!idleMe.user, "idle session should be rejected");
  assert(!agedMe.user, "aged session should be rejected");
  assert(activeMe.user?.handle === active, "active session should still work");
  console.log("check-sessions: age and inactivity expiry passed");
  process.exit(0);
}

const user = await signup(`cap${stamp}`.slice(0, 20));
const first = await request(user, "/api/posts", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ body: `cap post one ${stamp}` }),
});
assert(first.status === 201, `first post should succeed, got ${first.status}`);
const second = await request(user, "/api/posts", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ body: `cap post two ${stamp}` }),
});
assert(second.status === 507, `second post should hit the cap, got ${second.status}`);
assert(typeof second.data?.error === "string" && second.data.error.length > 0, "post cap should return a JSON error");

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
async function upload() {
  const form = new FormData();
  form.set("file", new Blob([png], { type: "image/png" }), "pixel.png");
  return request(user, "/api/media", { method: "POST", body: form });
}
const firstUpload = await upload();
assert(firstUpload.status === 201, `first upload should succeed, got ${firstUpload.status}`);
const secondUpload = await upload();
assert(secondUpload.status === 507, `second upload should hit the cap, got ${secondUpload.status}`);
assert(typeof secondUpload.data?.error === "string", "media cap should return a JSON error");

const idleHandle = `idle${stamp}`.slice(0, 20);
const agedHandle = `aged${stamp}`.slice(0, 20);
const activeHandle = `live${stamp}`.slice(0, 20);
const idleSession = await signup(idleHandle);
const agedSession = await signup(agedHandle);
const activeSession = await signup(activeHandle);
const activeMe = await request(activeSession, "/api/me");
assert(activeMe.data.user?.handle === activeHandle, "fresh session should work");

console.log(
  JSON.stringify({
    password: PASSWORD,
    idleHandle,
    agedHandle,
    activeHandle,
    idleCookie: idleSession.header(),
    agedCookie: agedSession.header(),
    activeCookie: activeSession.header(),
  }),
);
console.log("verify-hardening: storage caps passed");
