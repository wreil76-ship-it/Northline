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
const reader = await signup("reader");
const crew = await signup("crew");
const writer = await signup("writer");
const stranger = await signup("stranger");
const privateWriter = await signup("private");
const pending = await signup("pending");

const settings = (member, body) => call(member.jar, "/api/me", "PATCH", body);
const relate = (member, target, action) => call(member.jar, "/api/users/" + target.handle + "/relate", "POST", { action });
async function post(member, body, replyToId) {
  return (await call(member.jar, "/api/posts", "POST", { body, replyToId, replyControl: "everyone" }, 201)).post;
}
const feed = async (extra = "") => (await call(reader.jar, "/api/feed?replies=crew" + extra)).posts;
const has = (posts, post) => posts.some(({ id }) => id === post.id);

await settings(crew, { location: "Belleville, ON" });
await settings(privateWriter, { visibility: "approved" });
await settings(pending, { visibility: "approved" });
await relate(reader, crew, "follow");
assert.equal((await relate(reader, pending, "follow")).status, "pending");
await relate(crew, privateWriter, "follow");
await relate(privateWriter, crew, "approve");

const root = await post(writer, "Visible thread");
const reply = await post(crew, "Crew reply in the feed", root.id);
const unrelated = await post(stranger, "Stranger reply", root.id);
const notApproved = await post(pending, "Pending follow reply", root.id);
const protectedRoot = await post(privateWriter, "Restricted conversation");
const protectedReply = await post(crew, "Reply in restricted conversation", protectedRoot.id);
const publicIntermediate = await post(crew, "Public reply with private ancestor", protectedReply.id);
const ownReply = await post(reader, "Reader reply", root.id);

for (const suffix of ["", "&tab=following", "&scope=canada", "&tab=following&scope=canada"]) {
  const posts = await feed(suffix);
  const match = posts.filter(({ id }) => id === reply.id);
  assert.equal(match.length, 1);
  assert.deepEqual(match[0].replyContext, { id: root.id, authorHandle: writer.handle });
  for (const excluded of [unrelated, notApproved, protectedReply, publicIntermediate, ownReply]) {
    assert.equal(has(posts, excluded), false, excluded.body);
  }
}
assert.equal(has(await feed("&location=Toronto%2C%20ON"), reply), false);
assert.equal(has((await call(reader.jar, "/api/feed")).posts, reply), false);
const thread = await call(reader.jar, "/api/posts/" + root.id);
assert.equal(has(thread.replies, unrelated), true);
assert.equal(has(thread.replies, reply), true);

const mutedRoot = await post(stranger, "Other thread");
const mutedReply = await post(crew, "Reply to muted account", mutedRoot.id);
assert.equal(has(await feed(), mutedReply), true);
await relate(reader, stranger, "mute");
assert.equal(has(await feed(), mutedReply), false);
await relate(reader, stranger, "unmute");
await relate(stranger, reader, "block");
assert.equal(has(await feed(), mutedReply), false);

const deletedRoot = await post(writer, "Soon removed");
const deletedReply = await post(crew, "Reply to removed post", deletedRoot.id);
await call(writer.jar, "/api/posts/" + deletedRoot.id, "DELETE");
assert.equal(has(await feed(), deletedReply), false);

if (process.env.LOCAL_BROWSER_FIXTURE) {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(process.env.LOCAL_BROWSER_FIXTURE, JSON.stringify({
    cookies: [...reader.jar].map(([name, value]) => ({ name, value, url: base.origin })),
    rootId: root.id, handle: writer.handle,
  }), { mode: 0o600 });
}
console.log("Crew replies: visibility, private ancestors, pending follows, mute/block/removal, Canada and legacy feed passed.");
