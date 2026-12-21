import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (base.hostname !== "127.0.0.1") throw new Error("Use an isolated local Giv’er database.");
const token = randomBytes(3).toString("hex");

async function call(person, path, method = "GET", body) {
  const headers = { origin: base.origin, "sec-fetch-site": "same-origin", cookie: [...person.jar].map(pair => pair.join("=")).join("; ") };
  if (method !== "GET" && person.jar.has("nl_csrf")) headers["x-csrf-token"] = person.jar.get("nl_csrf");
  if (body) headers["content-type"] = "application/json";
  const response = await fetch(new URL(path, base), { method, headers, body: body && JSON.stringify(body) });
  for (const raw of response.headers.getSetCookie()) {
    const pair = raw.split(";")[0], sep = pair.indexOf("=");
    person.jar.set(pair.slice(0, sep), pair.slice(sep+1));
  }
  return { status: response.status, data: await response.json() };
}
function ok(res, code = 200) {
  assert.equal(res.status, code, JSON.stringify(res.data));
  return res.data;
}
async function signup(prefix) {
  const person = { handle: prefix+token, jar: new Map() };
  ok(await call(person, "/api/auth/signup", "POST", {
    handle: person.handle, displayName: person.handle, email: person.handle+"@giver.test", password: "Isolated-follow-test-A5!"
  }));
  return person;
}
const viewer = await signup("viewer");
const author = await signup("author");
const other = await signup("other");
const post = ok(await call(author, "/api/posts", "POST", {body: "An ordinary public post for this local test."}), 201).post;
const follow = (who, whom) => call(who, "/api/users/"+whom.handle+"/relate", "POST", { action:"follow" });
const entry = async (who, tab="latest") => ok(await call(who, "/api/feed?tab="+tab)).posts.find(p=>p.id===post.id);
assert.equal((await entry(viewer)).author.followStatus, null);
assert.equal(ok(await follow(viewer, author)).status, "accepted");
assert.equal((await entry(viewer)).author.followStatus, "accepted");
assert.equal((await entry(viewer, "following")).author.followStatus, "accepted");
assert.equal((await entry(other)).author.followStatus, null);
ok(await call(author, "/api/me", "PATCH", {visibility:"approved"}));
assert.equal(ok(await follow(viewer, author)).status, "accepted");
assert.equal(ok(await follow(other, author)).status, "pending");
assert.equal(await entry(other), undefined);
assert.equal((await entry(viewer)).author.followStatus, "accepted");
ok(await call(author, "/api/users/"+other.handle+"/relate", "POST", {action:"approve"}));
assert.equal((await entry(other, "following")).author.followStatus, "accepted");
ok(await call(viewer, "/api/users/"+author.handle+"/relate", "POST", {action:"unfollow"}));
assert.equal(await entry(viewer, "following"), undefined);
console.log("Feed Follow: initial status, viewer isolation, accepted follows, and private requests passed.");
