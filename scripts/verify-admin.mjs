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
  if (session?.header()) headers.set("cookie", session.header());
  const method = (init.method ?? "GET").toUpperCase();
  if (session && method !== "GET" && method !== "HEAD") headers.set("x-csrf-token", session.csrf());
  const response = await fetch(BASE + path, { ...init, headers });
  session?.store(response);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data, text };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertNoPrivateFields(payload, path = "payload") {
  if (!payload || typeof payload !== "object") return;
  if (Array.isArray(payload)) {
    payload.forEach((item, index) => assertNoPrivateFields(item, `${path}[${index}]`));
    return;
  }
  for (const [key, value] of Object.entries(payload)) {
    const lowered = key.toLowerCase();
    assert(
      !["email", "password", "password_hash", "passwordhash", "ip", "ip_address", "ipaddress", "user_agent", "useragent", "device"].includes(lowered),
      `${path} exposed private field ${key}`,
    );
    assertNoPrivateFields(value, `${path}.${key}`);
  }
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

const stamp = Date.now().toString(36);
const adminHandle = `admin${stamp}`.slice(0, 20);
const memberHandle = `member${stamp}`.slice(0, 20);

const guestAdmin = await request(null, "/admin");
assert(guestAdmin.status === 401, `unauthenticated /admin expected 401, got ${guestAdmin.status}`);
const guestApi = await request(null, "/api/admin/overview");
assert(guestApi.status === 401, `unauthenticated /api/admin/overview expected 401, got ${guestApi.status}`);
const guestMembers = await request(null, "/api/admin/members");
assert(guestMembers.status === 401, `unauthenticated /api/admin/members expected 401, got ${guestMembers.status}`);
const guestSuspend = await request(null, "/api/admin/suspend", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ handle: memberHandle, suspended: true }),
});
assert(guestSuspend.status === 401, `unauthenticated /api/admin/suspend expected 401, got ${guestSuspend.status}`);

const admin = await signup(adminHandle);
const member = await signup(memberHandle);

const adminMe = await request(admin, "/api/me");
assert(adminMe.data?.user?.isAdmin === true, "first account should be admin when ADMIN_HANDLES is unset");
const memberMe = await request(member, "/api/me");
assert(memberMe.data?.user?.isAdmin === false, "later accounts should not be admin");

const memberAdminPage = await request(member, "/admin");
assert(memberAdminPage.status === 403, `non-admin /admin expected 403, got ${memberAdminPage.status}`);
const memberOverview = await request(member, "/api/admin/overview");
assert(memberOverview.status === 403, `non-admin overview expected 403, got ${memberOverview.status}`);
const memberMembers = await request(member, "/api/admin/members");
assert(memberMembers.status === 403, `non-admin members expected 403, got ${memberMembers.status}`);
const memberSuspend = await request(member, "/api/admin/suspend", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ handle: adminHandle, suspended: true }),
});
assert(memberSuspend.status === 403, `non-admin suspend expected 403, got ${memberSuspend.status}`);

const post = await request(member, "/api/posts", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ body: "Hello from the admin verification account." }),
});
assert(post.status === 201, `member post failed: ${JSON.stringify(post.data)}`);

const report = await request(admin, "/api/reports", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ postId: post.data.post.id, category: "spam", details: "Verification report" }),
});
assert(report.status === 201, `report failed: ${JSON.stringify(report.data)}`);

const overview = await request(admin, "/api/admin/overview");
assert(overview.status === 200, `admin overview failed: ${JSON.stringify(overview.data)}`);
assertNoPrivateFields(overview.data);
assert(overview.data.stats.totalMembers >= 2, "total members should include both accounts");
assert(overview.data.stats.signups24h >= 2, "24h signups should include both accounts");
assert(overview.data.stats.signups7d >= 2, "7d signups should include both accounts");
assert(overview.data.stats.signups30d >= 2, "30d signups should include both accounts");
assert(overview.data.stats.totalPosts >= 1, "total posts should include the new post");
assert(overview.data.stats.openReports >= 1, "open reports should include the new report");
assert(Array.isArray(overview.data.dailySignups) && overview.data.dailySignups.length === 14, "daily signups should cover 14 days");
assert(
  overview.data.dailySignups.reduce((sum, row) => sum + row.signups, 0) >= 2,
  "daily signup breakdown should include recent accounts",
);
assert(
  overview.data.reports.some((item) => item.targetHandle === memberHandle && item.reporterHandle === adminHandle),
  "open report should list public handles only",
);

const members = await request(admin, `/api/admin/members?q=${encodeURIComponent(memberHandle)}`);
assert(members.status === 200, `admin members failed: ${JSON.stringify(members.data)}`);
assertNoPrivateFields(members.data);
assert(members.data.members.length === 1, "search should find the recent member");
assert(members.data.members[0].handle === memberHandle, "member handle should match");
assert(members.data.members[0].displayName === memberHandle, "member display name should match");
assert(members.data.members[0].postCount >= 1, "member post count should include the new post");
assert(members.data.members[0].status === "active", "new member should be active");
assert(typeof members.data.members[0].joinedAt === "string", "join date should be present");

const adminPage = await request(admin, "/admin");
assert(adminPage.status === 200, `admin /admin expected 200, got ${adminPage.status}`);
assert(!adminPage.text.includes(`${adminHandle}@giver.test`), "admin page should not include email addresses");
assert(!adminPage.text.includes(`${memberHandle}@giver.test`), "admin page should not include member emails");

const selfSuspend = await request(admin, "/api/admin/suspend", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ handle: adminHandle, suspended: true }),
});
assert(selfSuspend.status === 400, `self-suspension expected 400, got ${selfSuspend.status}`);

const suspend = await request(admin, "/api/admin/suspend", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ handle: memberHandle, suspended: true }),
});
assert(suspend.status === 200, `suspend failed: ${JSON.stringify(suspend.data)}`);

const suspendedLogin = jar();
await ready(suspendedLogin);
const loginBlocked = await request(suspendedLogin, "/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ login: memberHandle, password: PASSWORD }),
});
assert(loginBlocked.status === 403, `suspended login expected 403, got ${loginBlocked.status}`);

const suspendedList = await request(admin, `/api/admin/members?q=${encodeURIComponent(memberHandle)}&status=suspended`);
assert(suspendedList.data.members[0]?.status === "suspended", "suspended filter should show the account");

const unsuspend = await request(admin, "/api/admin/suspend", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ handle: memberHandle, suspended: false }),
});
assert(unsuspend.status === 200, `unsuspend failed: ${JSON.stringify(unsuspend.data)}`);

const restored = jar();
await ready(restored);
const loginOk = await request(restored, "/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ login: memberHandle, password: PASSWORD }),
});
assert(loginOk.status === 200, `unsuspended login failed: ${JSON.stringify(loginOk.data)}`);

console.log("verify-admin: ok");
