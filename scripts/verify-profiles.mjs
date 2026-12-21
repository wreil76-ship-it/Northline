import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3117";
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

async function post(member, body) {
  const result = await request(member.jar, "/api/posts", "POST", body);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.post.id;
}

function profile(viewer, author, tab) {
  return request(viewer.jar, `/api/users/${author.handle}${tab ? `?tab=${tab}` : ""}`);
}

function ids(result) {
  assert.equal(result.status, 200, JSON.stringify(result.data));
  return result.data.posts.map(({ id }) => id);
}

const author = await signup("profile");
const viewer = await signup("viewer");
const parent = await signup("parent");
const textPost = await post(author, { body: "Text timeline entry" });
const parentPost = await post(parent, { body: "Public parent entry" });
const reply = await post(author, { body: "Reply timeline entry", replyToId: parentPost });
const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#c4454f" } }).png().toBuffer();
const form = new FormData();
form.set("file", new Blob([png], { type: "image/png" }), "profile-test.png");
const upload = await request(author.jar, "/api/media", "POST", form);
assert.equal(upload.status, 201, JSON.stringify(upload.data));
const media = await post(author, { body: "Media timeline entry", mediaId: upload.data.id });

const defaultData = await profile(viewer, author);
assert.equal(defaultData.data.tab, "posts");
assert.ok(defaultData.data.profile.createdAt);
assert.deepEqual(ids(defaultData), [media, textPost]);
assert.deepEqual(ids(await profile(viewer, author, "replies")), [reply]);
assert.deepEqual(ids(await profile(viewer, author, "media")), [media]);
assert.equal((await profile(viewer, author, "likes")).status, 400);

assert.equal((await request(parent.jar, "/api/me", "PATCH", { visibility: "approved" })).status, 200);
assert.deepEqual(ids(await profile(viewer, author, "replies")), []);
assert.equal((await request(author.jar, "/api/me", "PATCH", { visibility: "approved", hideFollowLists: true })).status, 200);
for (const tab of ["posts", "replies", "media"]) {
  const result = await profile(viewer, author, tab);
  assert.equal(result.data.profile.canView, false);
  assert.equal(result.data.profile.postCount, null);
  assert.equal(result.data.profile.followers, null);
  assert.deepEqual(ids(result), []);
}
assert.equal((await request(viewer.jar, `/api/users/${author.handle}/relate`, "POST", { action: "follow" })).data.status, "pending");
assert.equal((await request(author.jar, `/api/users/${viewer.handle}/relate`, "POST", { action: "approve" })).status, 200);
assert.deepEqual(ids(await profile(viewer, author, "media")), [media]);

const page = await request(viewer.jar, `/u/${author.handle}`);
assert.equal(page.status, 200);
assert.match(page.data, /^<!DOCTYPE html>/i);
assert.equal((await request(author.jar, `/api/users/${viewer.handle}/relate`, "POST", { action: "block" })).status, 200);
assert.equal((await profile(viewer, author, "media")).status, 404);
console.log("Profile route, Posts / Replies / Media, approval, hidden follow counts, and block visibility passed.");
