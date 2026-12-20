import { randomBytes } from "node:crypto";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const PASSWORD = process.env.VERIFY_PASSWORD || `${randomBytes(9).toString("base64url")}A1`;
const NEW_PASSWORD = `${randomBytes(9).toString("base64url")}B2`;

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
  return me;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const stamp = Date.now().toString(36);
const handle = `reset${stamp}`.slice(0, 20);
const session = jar();
await ready(session);

const signup = await request(session, "/api/auth/signup", {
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
assert(signup.status === 200, `signup failed: ${JSON.stringify(signup.data)}`);
assert(Array.isArray(signup.data.recoveryCodes), "signup should return recovery codes");
assert(signup.data.recoveryCodes.length === 8, "signup should return 8 recovery codes");
assert(
  signup.data.recoveryCodes.every((code) => /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code)),
  "recovery codes should be readable grouped codes",
);
assert(!JSON.stringify(signup.data).includes("scrypt$"), "signup must not return password or code hashes");

const unusedAfterSignup = await request(session, "/api/recovery-codes");
assert(unusedAfterSignup.status === 200 && unusedAfterSignup.data.unused === 8, "new account should have 8 unused codes");

const firstCode = signup.data.recoveryCodes[0];
const secondCode = signup.data.recoveryCodes[1];

const reset = await request(jar(), "/api/auth/reset", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    login: handle,
    recoveryCode: firstCode,
    password: NEW_PASSWORD,
  }),
});
assert(reset.status === 200 && reset.data.ok === true, `reset failed: ${JSON.stringify(reset.data)}`);

const staleSession = await request(session, "/api/me");
assert(staleSession.data.user === null, "password reset should invalidate existing sessions");

const oldLogin = jar();
await ready(oldLogin);
const oldPassword = await request(oldLogin, "/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ login: handle, password: PASSWORD }),
});
assert(oldPassword.status === 401, "old password should no longer sign in");

const reused = await request(jar(), "/api/auth/reset", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    login: handle,
    recoveryCode: firstCode,
    password: `${NEW_PASSWORD}x`,
  }),
});
assert(reused.status === 401, "used recovery code should fail");
assert(reused.data.error === "Those reset details did not match.", "used code should return a generic error");

const unknown = await request(jar(), "/api/auth/reset", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    login: `missing${stamp}`.slice(0, 20),
    recoveryCode: secondCode,
    password: NEW_PASSWORD,
  }),
});
assert(unknown.status === 401 && unknown.data.error === reused.data.error, "unknown accounts should use the same generic error");

const newLogin = jar();
await ready(newLogin);
const signedIn = await request(newLogin, "/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ login: handle, password: NEW_PASSWORD }),
});
assert(signedIn.status === 200, `new password should sign in: ${JSON.stringify(signedIn.data)}`);

const unusedAfterReset = await request(newLogin, "/api/recovery-codes");
assert(unusedAfterReset.data.unused === 7, "one recovery code should be consumed");

const regenerated = await request(newLogin, "/api/recovery-codes", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ password: NEW_PASSWORD }),
});
assert(regenerated.status === 200, `regenerate failed: ${JSON.stringify(regenerated.data)}`);
assert(regenerated.data.recoveryCodes.length === 8, "regenerate should return 8 new codes");
assert(
  !regenerated.data.recoveryCodes.includes(secondCode),
  "regenerated set should not reuse the previous unused code",
);

const oldCodeReset = await request(jar(), "/api/auth/reset", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    login: handle,
    recoveryCode: secondCode,
    password: `${NEW_PASSWORD}Z9`,
  }),
});
assert(oldCodeReset.status === 401, "old recovery codes should stop working after regenerate");

const freshReset = await request(jar(), "/api/auth/reset", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    login: `${handle}@giver.test`,
    recoveryCode: regenerated.data.recoveryCodes[0].toLowerCase(),
    password: PASSWORD,
  }),
});
assert(freshReset.status === 200, `fresh recovery code should reset by email: ${JSON.stringify(freshReset.data)}`);

console.log("verify-recovery: signup, reset, session invalidation, and regenerate checks passed");
