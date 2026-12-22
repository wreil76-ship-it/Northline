import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (base.hostname !== "127.0.0.1") throw new Error("Use an isolated local Giv’er database.");
const tag = randomBytes(3).toString("hex");
async function call(jar, path, method = "GET", body, expected = 200) {
  const headers = { origin: base.origin, "sec-fetch-site": "same-origin", cookie: [...jar].map(pair=>pair.join("=")).join("; ") };
  if (method !== "GET" && jar.has("nl_csrf")) headers["x-csrf-token"] = jar.get("nl_csrf");
  if (body) headers["content-type"] = "application/json";
  const r = await fetch(new URL(path, base), {method, headers, body: body && JSON.stringify(body)});
  for (const c of r.headers.getSetCookie()) {
    const pair = c.split(";")[0], i = pair.indexOf("=");
    jar.set(pair.slice(0,i), pair.slice(i+1));
  }
  const data = await r.json();
  assert.equal(r.status, expected, JSON.stringify(data));
  return data;
}
async function signup(prefix) {
  const handle=prefix+tag, jar=new Map();
  await call(jar,"/api/auth/signup","POST",{handle,displayName:handle,email:handle+"@giver.test",password:"Isolated-feed-CA-1a!"});
  return {handle,jar};
}

const reader = await signup("reader"), peer = await signup("peer"), extra = await signup("extra");
const inbox = () => call(reader.jar, "/api/notifications");
const unread = async () => (await call(reader.jar, "/api/notifications?unread=1")).unread;
const post = async (actor, body, replyToId) => (await call(actor.jar, "/api/posts", "POST",
  { body, replyToId, replyControl: "everyone" }, 201)).post;
const act = (actor, postId, action, reaction) => call(actor.jar, `/api/posts/${postId}/react`, "POST", { action, reaction });
const relate = (actor, target, action) => call(actor.jar, `/api/users/${target.handle}/relate`, "POST", { action });

await call(new Map(), "/api/notifications", "GET", undefined, 401);
assert.equal((await inbox()).items.length, 0);
assert.equal(await unread(), 0);
const root = await post(reader, "Notification test post");
await act(reader, root.id, "like");
await act(peer, root.id, "like");
const reply = await post(peer, `Reply notifying @${reader.handle}`, root.id);
const mention = await post(peer, `Standalone hello @${reader.handle}`);
await act(extra, root.id, "boost");
let first = await inbox();
assert.deepEqual(first.items.map((n) => n.kind).sort(), ["boost", "mention", "reaction", "reply"]);
assert.equal(first.items.find((n) => n.kind === "reply").postId, reply.id);
const alertThread = await call(reader.jar, `/api/posts/${reply.id}`);
assert.equal(alertThread.post.id, reply.id);
assert.equal(alertThread.parent.id, root.id);
assert.equal(alertThread.parent.body, root.body);
assert.equal((await call(reader.jar, `/api/posts/${root.id}`)).parent, null);
assert(first.items.every((n) => n.unread));
assert.equal(await unread(), 4);
assert.equal((await call(extra.jar, "/api/notifications")).items.length, 0);

await call(reader.jar, "/api/notifications", "POST", { through: "invalid" }, 400);
const later = await post(extra, "New reply after inbox loaded", root.id);
await call(reader.jar, "/api/notifications", "POST", { through: first.through });
assert.equal(await unread(), 1);
assert.deepEqual((await inbox()).items.filter((n) => n.unread).map((n) => n.postId), [later.id]);
await act(peer, root.id, "reaction", "laugh");
assert.equal(await unread(), 1);
assert.equal((await inbox()).items.find((n) => n.kind === "reaction").reaction, "laugh");
await act(peer, root.id, "reaction", null);
assert.equal((await inbox()).items.some((n) => n.kind === "reaction"), false);
const parentForSafety = await post(extra, "Parent visibility test");
const answerForSafety = await post(reader, "Reply to other account", parentForSafety.id);
assert.equal((await call(reader.jar, `/api/posts/${answerForSafety.id}`)).parent.id, parentForSafety.id);
await relate(reader, extra, "mute");
assert.equal((await call(reader.jar, `/api/posts/${answerForSafety.id}`)).parent, null);
assert.equal(await unread(), 0);
assert.equal((await inbox()).items.some((n) => n.handle === extra.handle), false);
await relate(reader, extra, "unmute");
await relate(extra, reader, "block");
assert.equal((await call(reader.jar, `/api/posts/${answerForSafety.id}`)).parent, null);
assert.equal(await unread(), 0);
assert.equal((await inbox()).items.some((n) => n.handle === extra.handle), false);
await call(peer.jar, `/api/posts/${mention.id}`, "DELETE");
assert.equal((await inbox()).items.some((n) => n.postId === mention.id), false);

await call(peer.jar, "/api/me", "PATCH", { visibility: "approved" });
await post(peer, `Private mention @${reader.handle}`);
assert.equal((await inbox()).items.length, 0);
await relate(reader, peer, "follow");
assert.equal((await inbox()).items.length, 0);
await relate(peer, reader, "approve");
assert.equal((await inbox()).items.length, 2);

const hiddenParent = await post(peer, "Parent for deletion");
await post(reader, "Answer below removed parent", hiddenParent.id).then(async (answer) => {
  const nested = await post(peer, "Nested reply eventually removed from notifications", answer.id);
  assert.equal((await inbox()).items.some((n) => n.postId === nested.id), true);
  await call(peer.jar, `/api/posts/${hiddenParent.id}`, "DELETE");
  assert.equal((await inbox()).items.some((n) => n.postId === nested.id), false);
  assert.equal((await call(reader.jar, `/api/posts/${answer.id}`)).parent, null);
  assert.equal((await call(peer.jar, `/api/posts/${nested.id}`)).parent.id, answer.id);
});

const exported = await call(reader.jar, "/api/export");
assert(exported.profile.notifications_seen_at);
if (process.env.LOCAL_BROWSER_FIXTURE) {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(process.env.LOCAL_BROWSER_FIXTURE, JSON.stringify({
    cookies: [...reader.jar].map(([name, value]) => ({ name, value, url: base.origin })),
    replyId: reply.id,
  }), { mode: 0o600 });
}
console.log("Notifications API passed: no self/duplicate alerts; read boundary, account isolation, removed activity, private posts, blocks, mutes and hidden threads.");
