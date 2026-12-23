import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3117";
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname), "Use an isolated local server");
const stamp = randomBytes(4).toString("hex");
const password = `${randomBytes(12).toString("base64url")}A1`;

async function request(jar, route, method = "GET", body) {
  const headers = new Headers({ origin: base, "sec-fetch-site": "same-origin" });
  if (jar.size) headers.set("cookie", Array.from(jar, ([key, value]) => `${key}=${value}`).join("; "));
  if (!["GET", "HEAD"].includes(method)) headers.set("x-csrf-token", decodeURIComponent(jar.get("nl_csrf") ?? ""));
  if (body !== undefined && !(body instanceof FormData)) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(body);
  }
  const response = await fetch(base + route, { method, headers, body });
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(";")[0];
    const separator = pair.indexOf("=");
    jar.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
  const raw = await response.text();
  const data = response.headers.get("content-type")?.includes("application/json") ? JSON.parse(raw) : raw;
  return { status: response.status, data };
}

async function signup(prefix) {
  const handle = `${prefix}${stamp}`;
  const jar = new Map();
  assert.equal((await request(jar, "/api/me")).status, 200);
  const result = await request(jar, "/api/auth/signup", "POST", {
    handle, displayName: handle, email: `${handle}@giver.test`, password,
  });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return { handle, jar };
}


const owner = await signup("owner");
const follower = await signup("member");
const viewer = await signup("viewer");
const followed = await signup("followed");

function relate(from, to, action) {
  return request(from.jar, `/api/users/${to.handle}/relate`, "POST", { action });
}
function settings(member, data) {
  return request(member.jar, "/api/me", "PATCH", data);
}
function list(viewer, owner, type) {
  return request(viewer.jar, `/u/${owner.handle}/${type}`);
}
function nativeList(viewer, owner, type) {
  return request(viewer.jar, `/api/users/${owner.handle}/${type}`);
}
function counts(viewer, owner) {
  return request(viewer.jar, `/api/users/${owner.handle}`).then(r => ({
    followers: r.data.profile.followers, following: r.data.profile.following,
  }));
}
function includesMember(page, member) {
  return page.data.includes(`href="/u/${member.handle}"`) || page.data.includes(JSON.stringify({ href: `/u/${member.handle}` }).slice(1,-1).replaceAll('"', '\\"'));
}
function denied(page, expected) {
  // Next may have started streaming its shared layout before the access decision.
  if (page.status !== expected) {
    assert.equal(page.status, 200);
    assert.match(page.data, new RegExp(`NEXT_HTTP_ERROR_FALLBACK;${expected}`));
  }
  assert.doesNotMatch(page.data, /follow-list-members|follow-list-person/);
}
denied(await list({ jar: new Map() }, owner, "followers"), 401);
assert.equal((await nativeList({ jar: new Map() }, owner, "followers")).status, 401);
assert.equal((await relate(follower, owner, "follow")).data.status, "accepted");
assert.equal((await relate(owner, followed, "follow")).data.status, "accepted");
assert.deepEqual(await counts(owner, owner), { followers: 1, following: 1 });
assert.deepEqual(await counts(viewer, owner), { followers: 1, following: 1 });
const nativeFollowers = await nativeList(owner, owner, "followers");
assert.equal(nativeFollowers.status, 200);
assert.deepEqual(nativeFollowers.data.members.map(m => m.handle), [follower.handle]);
assert.deepEqual(Object.keys(nativeFollowers.data.members[0]).sort(), ["avatarColor","avatarUrl","displayName","founderBadge","handle","id"].sort());
assert.deepEqual((await nativeList(owner, owner, "following")).data.members.map(m => m.handle), [followed.handle]);
assert.deepEqual((await nativeList(owner, owner, "followers?page=2")).data, {members: [], page: 2, hasNext: false});
assert.equal((await nativeList(owner, owner, "followers?page=0")).status, 404);
assert.equal((await nativeList(owner, owner, "followers?page=1001")).status, 404);
assert.equal((await nativeList(owner, owner, "followers?page=1&page=2")).status, 404);
const followersPage = await list(owner, owner, "followers");
assert.equal(followersPage.status, 200);
assert.equal(includesMember(followersPage, follower), true);
assert.equal(includesMember(followersPage, followed), false);
assert.equal(includesMember(await list(owner, owner, "following"), followed), true);
assert.ok(!followersPage.data.includes(`${follower.handle}@giver.test`));
denied(await list(owner, owner, "not-a-list"), 404);
assert.equal((await list(owner, owner, "followers?page=2")).status, 200);

assert.equal((await settings(follower, { hideFollowLists: true })).status, 200);
assert.equal(includesMember(await list(viewer, owner, "followers"), follower), false);
assert.deepEqual((await nativeList(viewer, owner, "followers")).data.members, []);
assert.equal(includesMember(await list(owner, owner, "followers"), follower), true);
assert.deepEqual(await counts(viewer, owner), { followers: 0, following: 1 });

assert.equal((await relate(viewer, followed, "block")).data.blocked, true);
assert.equal(includesMember(await list(viewer, owner, "following"), followed), false);
assert.deepEqual((await nativeList(viewer, owner, "following")).data.members, []);
assert.deepEqual(await counts(viewer, owner), { followers: 0, following: 0 });

assert.equal((await settings(owner, { hideFollowLists: true })).status, 200);
assert.deepEqual(await counts(viewer, owner), { followers: null, following: null });
denied(await list(viewer, owner, "following"), 404);
assert.equal((await nativeList(viewer, owner, "following")).status, 404);
assert.equal(includesMember(await list(owner, owner, "following"), followed), true);

assert.equal((await settings(owner, { hideFollowLists: false, visibility: "approved" })).status, 200);
assert.equal((await relate(viewer, owner, "follow")).data.status, "pending");
assert.deepEqual(await counts(owner, owner), { followers: 1, following: 1 });
denied(await list(viewer, owner, "followers"), 404);
assert.equal((await nativeList(viewer, owner, "followers")).status, 404);
assert.equal((await relate(owner, viewer, "approve")).status, 200);
assert.equal((await list(viewer, owner, "followers")).status, 200);
assert.equal(includesMember(await list(viewer, owner, "followers"), follower), false);
assert.deepEqual(await counts(owner, owner), { followers: 2, following: 1 });
assert.equal((await relate(owner, viewer, "block")).data.blocked, true);
denied(await list(viewer, owner, "followers"), 404);
assert.equal((await nativeList(viewer, owner, "followers")).status, 404);
console.log("Follow counts, linked members, privacy settings, approval and blocked-account behavior passed.");
