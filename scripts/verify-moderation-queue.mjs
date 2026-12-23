import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3118";
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname), "Use an isolated local server");
const password = randomBytes(12).toString("base64url") + "A1";

async function request(jar, path, method = "GET", body) {
  const response = await fetch(base + path, {
    method, headers: {
      origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json",
      cookie: [...jar].map(([k,v]) => k + "=" + v).join("; "),
      "x-csrf-token": decodeURIComponent(jar.get("nl_csrf") ?? ""),
    }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const cookie of response.headers.getSetCookie()) {
    const part = cookie.split(";")[0], equal = part.indexOf("=");
    jar.set(part.slice(0,equal), part.slice(equal+1));
  }
  return {status: response.status, data: await response.json(), cache: response.headers.get("cache-control")};
}

async function signup(handle) {
  const jar = new Map();
  const res = await request(jar, "/api/auth/signup", "POST", {
    handle, displayName: handle, email: handle+"@giver.test", password,
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return {jar,handle};
}

const owner = await signup("queueowner");
const target = await signup("queuetarget");
const members = [];
for(let i=0; i<5; i++) members.push(await signup("queuemember"+i));
const moderator = members[4];
assert.equal((await request(owner.jar, "/api/admin/moderator", "POST", {handle:moderator.handle, role:"moderator"})).status, 200);
const endpoint = "/api/moderation";
const postIds=[];
for(let i=0;i<9;i++) {
  const post=await request(target.jar,"/api/posts","POST",{body:"Synthetic moderation test post "+i});
  assert.equal(post.status,201,JSON.stringify(post.data));
  postIds.push(post.data.post.id);
}

let issued = 0;
for (const reporter of members) {
  for (let i=0; i<9; i++) {
    const category = issued === 43 ? "threats" : issued === 44 ? "doxxing" : "spam";
    const r = await request(reporter.jar, "/api/reports", "POST", {
      targetType:"post",postId:postIds[i],category,details:"Synthetic report "+issued,
    });
    assert.equal(r.status,201,JSON.stringify(r.data));
    issued++;
  }
}

const unauth = await request(new Map(), endpoint+"?status=active&page=1");
assert.equal(unauth.status, 401);
assert.ok(!unauth.data.reports && !unauth.data.counts);
const denied = await request(target.jar, endpoint+"?status=active&page=1");
assert.equal(denied.status, 403);
assert.ok(!denied.data.reports && !denied.data.counts);
const legacy = await request(owner.jar,endpoint);
assert.equal(legacy.status,200);
assert.equal(legacy.data.reports.length,45);
assert.ok(legacy.data.reports.every(r => typeof r.reporter_handle === "string"));

const first = await request(moderator.jar, endpoint+"?status=active&category=all&page=1");
assert.equal(first.status,200);
assert.match(first.cache,/no-store/);
assert.deepEqual(first.data.counts,{open:45,reviewing:0,closed:0,urgent:2});
assert.deepEqual(first.data.reports.slice(0,2).map(r=>r.category),["threats","doxxing"]);
assert.equal(first.data.reports[2].details,"Synthetic report 0");
assert.equal(first.data.reports.length,40);
assert.equal(first.data.hasMore,true);
assert.equal(first.data.page,1);
assert.doesNotMatch(JSON.stringify(first.data),/@giver\.test/);
const second = await request(owner.jar,endpoint+"?status=active&page=2");
assert.equal(second.data.reports.length,5);
assert.equal(second.data.hasMore,false);
assert.equal(new Set([...first.data.reports,...second.data.reports].map(r=>r.id)).size,45);
assert.equal((await request(owner.jar,endpoint+"?status=bad")).status,400);
assert.equal((await request(owner.jar,endpoint+"?category=bad")).status,400);
assert.equal((await request(owner.jar,endpoint+"?page=0")).status,400);
assert.equal((await request(owner.jar,endpoint+"?page=100001")).status,400);
const urgent = (await request(owner.jar,endpoint+"?status=active&category=threats&page=1")).data.reports;
assert.equal(urgent.length,1);
const id=urgent[0].id;
const action=endpoint+"/"+id;
assert.equal((await request(target.jar,action,"POST",{action:"dismiss",note:"Denied"})).status,403);
assert.equal((await request(moderator.jar,action,"POST",{action:"review"})).status,200);
const reviewing=await request(owner.jar,endpoint+"?status=reviewing&page=1");
assert.deepEqual(reviewing.data.reports.map(r=>r.id),[id]);
assert.equal(reviewing.data.counts.reviewing,1);

// Two different reviewers make conflicting decisions on one open case: only one may win.
const results=await Promise.all([
  request(owner.jar,action,"POST",{action:"dismiss",note:"Synthetic review not a violation"}),
  request(moderator.jar,action,"POST",{action:"remove",note:"Synthetic review found violation"}),
]);
assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
const closed=(await request(owner.jar,endpoint+"?status=closed&page=1")).data;
assert.equal(closed.reports.length,1);
assert.equal(closed.reports[0].id,id);
assert.ok(closed.reports[0].resolved_at);
assert.equal(closed.counts.closed,1);
assert.equal(closed.counts.urgent,1);
assert.equal((await request(moderator.jar,action,"POST",{action:"review"})).status,409);
const reopened=(await request(owner.jar,endpoint+"?status=active&page=1")).data;
assert.equal(reopened.reports.some(r=>r.id===id),false);
assert.equal(reopened.counts.reviewing,0);
assert.equal(reopened.counts.open,44);

// Revoked staff access must immediately remove both reports and aggregate totals.
assert.equal((await request(owner.jar,"/api/admin/moderator","POST",{handle:moderator.handle,role:"user"})).status,200);
const revoked=await request(moderator.jar,endpoint);
assert.equal(revoked.status,403);
assert.ok(!revoked.data.reports && !revoked.data.counts);
console.log("Moderator access, priority sorting, filters, paging, human decisions, audit history and conflict protection passed.");
