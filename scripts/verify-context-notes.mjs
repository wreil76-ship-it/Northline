import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
const base = new URL(process.env.BASE_URL ?? "http://127.0.0.1:3000");
if (base.hostname !== "127.0.0.1") throw new Error("Only run these writes against an isolated local database.");
const ownerHandle = process.env.CONTEXT_TEST_OWNER ?? "noteowner";
const stamp = randomBytes(3).toString("hex");

async function request(jar, path, method = "GET", body, csrf = true) {
  const headers = { origin: base.origin, "sec-fetch-site": "same-origin" };
  if (jar) {
    headers.cookie = [...jar.entries()].map(([k, v]) => k + "=" + v).join("; ");
    if (csrf && method !== "GET") headers["x-csrf-token"] = jar.get("nl_csrf") ?? "";
  }
  if (body) headers["content-type"] = "application/json";
  const res = await fetch(new URL(path, base), { method, headers, body: body && JSON.stringify(body) });
  for (const str of res.headers.getSetCookie()) {
    const pair = str.split(";")[0], at = pair.indexOf("=");
    jar?.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return { status: res.status, data: await res.json() };
}
function status(res, expected, label) {
  assert.equal(res.status, expected, label + ": " + JSON.stringify(res.data));
  return res.data;
}
async function signup(handle) {
  const jar = new Map();
  const res = await request(jar, "/api/auth/signup", "POST",
    { handle, displayName: handle, email: handle + "@giver.test", password: "Local-test-pass-1A!" });
  status(res, 200, "signup");
  return { jar, handle };
}
const owner = {jar:new Map(),handle:ownerHandle};
status(await request(owner.jar,"/api/auth/login","POST",{login:ownerHandle,password:"Local-isolated-owner-1A!"}),200,"seeded owner login");
const author = await signup("author" + stamp);
const writer = await signup("writer" + stamp);
const outsider = await signup("outsider" + stamp);
const moderator = await signup("reviewer" + stamp);
const notes = "/api/context-notes", review = notes + "/review", roles = "/api/admin/moderator";
const post = status(await request(author.jar, "/api/posts", "POST", {body:"This is an example claim for a local test."}), 201, "post").post;
const payload = { postId: post.id, body:"The statistics agency provides a revised estimate with its original table.",
  sourceUrl:"https://www.statcan.gc.ca/en/start?utm_source=test#heading" };
const inspect = async (member, id = post.id) => status(await request(member.jar, "/api/posts/" + id), 200, "read thread").post;
const action = async (member, id, next) => request(member.jar, review, "POST", { id, action: next });
const relation = async (member, handle, next) => request(member.jar, "/api/users/" + handle + "/relate", "POST", { action: next });
const grant = async (member, handle, role) => request(member.jar, roles, "POST", { handle, role });

status(await request(null, review), 401, "signed-out queue");
status(await request(outsider.jar, review), 403, "members cannot review notes");
status(await grant(outsider, outsider.handle, "moderator"), 403, "members cannot change roles");
status(await request(owner.jar, roles, "POST", {handle: moderator.handle, role: "moderator"}, false), 403, "role grant needs CSRF");
status(await grant(owner, owner.handle, "user"), 400, "configured owner not editable");
status(await grant(owner, moderator.handle, "moderator"), 200, "owner appoints a moderator");
const reviewerMe = status(await request(moderator.jar, "/api/me"), 200, "new moderator session").user;
assert.equal(reviewerMe.role, "moderator");
assert.equal(reviewerMe.isAdmin, false);
status(await grant(moderator, writer.handle, "moderator"), 403, "moderators cannot delegate access");
const reportID = status(await request(outsider.jar, "/api/reports", "POST", {
  targetType:"profile", handle:owner.handle, category:"spam", details:"Isolated test record."
}), 201, "file isolated report").id;
const reports = status(await request(moderator.jar, "/api/moderation"), 200, "moderator opens safety queue").reports;
const ownerReport = reportID ?? reports.find((item) => item.target_handle === owner.handle).id;
status(await request(moderator.jar, "/api/moderation/" + ownerReport, "POST",
  {action:"suspend", note:"Isolated permissions test"}), 403, "owner account remains protected");


status(await request(author.jar, notes, "POST", payload), 403, "cannot add note on own post");
status(await request(writer.jar, notes, "POST", {...payload,sourceUrl:"http://www.statcan.gc.ca/"}), 400, "HTTPS required");
status(await request(writer.jar, notes, "POST", {...payload,sourceUrl:"https://www.statcan.gc.ca/?access_token=secret"}), 400, "sensitive query refused");
status(await request(writer.jar, notes, "POST", {...payload,body:"This contains a personal email name@example.org."}), 400, "personal information refused");
const noteId = status(await request(writer.jar, notes, "POST", payload), 201, "submit note").id;
status(await request(writer.jar, notes, "POST", payload), 409, "no duplicate active note");
assert.equal((await inspect(outsider)).contextNote, null);
assert.equal(status(await request(outsider.jar, notes), 200, "only own notes").notes.length, 0);
status(await action(writer, noteId, "publish"), 403, "member cannot publish");
const ownPost = status(await request(moderator.jar, "/api/posts", "POST", {body:"Original post by the moderator in a test."}), 201, "moderator post").post;
const conflict = status(await request(outsider.jar, notes, "POST", {...payload,postId:ownPost.id}), 201, "note on moderator post").id;
status(await action(moderator, conflict, "publish"), 403, "no review on own post");
const queue = status(await request(moderator.jar, review), 200, "read review queue").notes;
assert(queue.some((item) => item.id === noteId));
assert(queue.some((item) => item.id === conflict && item.conflict));
status(await action(moderator, noteId, "publish"), 200, "publish note");
const publicNote = (await inspect(outsider)).contextNote;
assert.equal(publicNote.id, noteId);
assert.equal(publicNote.sourceUrl, "https://www.statcan.gc.ca/en/start");
assert(!("authorId" in publicNote) && !("authorHandle" in publicNote));
const feed = status(await request(outsider.jar, "/api/feed"), 200, "feed").posts;
assert.equal(feed.find((entry) => entry.id === post.id).contextNote.id, noteId);
status(await relation(outsider, writer.handle, "mute"), 200, "mute note writer");
assert.equal((await inspect(outsider)).contextNote, null);
status(await relation(outsider, writer.handle, "unmute"), 200, "unmute note writer");
assert.equal((await inspect(outsider)).contextNote.id, noteId);
status(await relation(outsider, writer.handle, "block"), 200, "block note writer");
assert.equal((await inspect(outsider)).contextNote, null);
status(await relation(outsider, writer.handle, "unblock"), 200, "unblock note writer");

status(await request(moderator.jar, notes, "POST", payload), 201, "reviewer may suggest notes");
const moderatorNote = status(await request(moderator.jar, notes), 200, "reviewer sees own note").notes[0].id;
status(await action(moderator, moderatorNote, "publish"), 403, "no self approval");
status(await action(owner, moderatorNote, "publish"), 409, "only one note published");
status(await request(author.jar, "/api/me", "PATCH", {visibility:"approved"}), 200, "parent becomes private");
status(await request(outsider.jar, "/api/posts/" + post.id), 404, "private post not visible");
assert.equal((await inspect(author)).contextNote, null);
assert(!status(await request(moderator.jar, review + "?status=published"), 200, "queue excludes private posts").notes.some((n) => n.id === noteId));
status(await request(author.jar, "/api/me", "PATCH", {visibility:"public"}), 200, "parent public again");
status(await request(writer.jar, notes + "?id=" + noteId, "DELETE"), 200, "author withdraws their note");
assert.equal((await inspect(outsider)).contextNote, null);
status(await action(owner, moderatorNote, "publish"), 200, "owner publishes replacement");
const exported = status(await request(writer.jar, "/api/export"), 200, "export shows notes");
assert.equal(exported.contextNotes[0].status, "withdrawn");
status(await grant(owner, moderator.handle, "user"), 200, "owner revokes");
status(await request(moderator.jar, review), 403, "existing session immediately loses moderator access");
status(await action(owner, moderatorNote, "withdraw"), 200, "owner withdraws reviewed note");
assert.equal((await inspect(outsider)).contextNote, null);
status(await request(author.jar, "/api/posts/" + post.id, "DELETE"), 200, "remove original post");
status(await request(outsider.jar, "/api/posts/" + post.id), 404, "removed post and its note stay hidden");
console.log("Context Notes and moderator access: visibility, queues, approvals, safeguards, permissions, and withdrawal passed.");
