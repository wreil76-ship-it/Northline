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

const owner = {jar:new Map(),handle:"queueowner"};
assert.equal((await request(owner.jar,"/api/auth/login","POST",{login:owner.handle,password:"Local-isolated-owner-1A!"})).status,200);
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
    const category = ["threats","doxxing","hate","sexual_content","nonconsensual_intimate_imagery","graphic_violence"][issued - 39] ?? "spam";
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
assert.deepEqual(first.data.counts,{open:45,reviewing:0,closed:0,urgent:4});
assert.deepEqual(first.data.reports.slice(0,4).map(r=>r.category),["threats","doxxing","nonconsensual_intimate_imagery","graphic_violence"]);
assert.equal(first.data.reports[4].details,"Synthetic report 0");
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
assert.equal(closed.counts.urgent,3);
assert.equal((await request(moderator.jar,action,"POST",{action:"review"})).status,409);
const reopened=(await request(owner.jar,endpoint+"?status=active&page=1")).data;
assert.equal(reopened.reports.some(r=>r.id===id),false);
assert.equal(reopened.counts.reviewing,0);
assert.equal(reopened.counts.open,44);

// New categories can be reported on profiles as well as posts.
assert.equal((await request(members[0].jar,"/api/reports","POST",{
  targetType:"profile",handle:target.handle,category:"hate",details:"Synthetic profile report"
})).status,201);
assert.equal((await request(members[1].jar,"/api/reports","POST",{
  targetType:"profile",handle:target.handle,category:"sexual_content",details:"Synthetic profile report"
})).status,201);
for (const category of ["hate","sexual_content","nonconsensual_intimate_imagery","graphic_violence"]) {
  const filtered=await request(owner.jar,endpoint+"?category="+category+"&status=active&page=1");
  assert.equal(filtered.status,200);
  assert.ok(filtered.data.reports.length > 0);
  assert.ok(filtered.data.reports.every(r=>r.category===category));
}
assert.equal((await request(members[2].jar,"/api/me","PATCH",{dmPolicy:"everyone"})).status,200);
const dm=await request(target.jar,"/api/messages/"+members[2].handle,"POST",{body:"Synthetic reported message"});
assert.equal(dm.status,201,JSON.stringify(dm.data));
const thread=await request(members[2].jar,"/api/messages/"+target.handle);
assert.equal(thread.status,200);
const evidence=thread.data.messages.find(m=>m.body==="Synthetic reported message");
assert.ok(evidence);
assert.equal((await request(members[2].jar,"/api/reports","POST",{
  targetType:"message",messageId:evidence.id,category:"nonconsensual_intimate_imagery",details:"Synthetic DM report"
})).status,201);
const messageCases=(await request(owner.jar,endpoint+"?category=nonconsensual_intimate_imagery&page=1")).data.reports;
assert.ok(messageCases.some(r=>r.target_type==="message" && r.message_evidence==="Synthetic reported message"));
// The iPhone safety controls use the existing protected endpoints. Check real
// database effects and ownership restrictions, not only the Swift wire format.
const member=members[3];
let feed=(await request(member.jar,"/api/feed?tab=latest")).data.posts;
assert.ok(feed.some(p=>p.id===postIds[0]));
assert.equal((await request(member.jar,"/api/posts/"+postIds[0],"DELETE",{})).status,404);
assert.ok((await request(target.jar,"/api/feed?tab=latest")).data.posts.some(p=>p.id===postIds[0]));
assert.equal((await request(target.jar,"/api/posts/"+postIds[0],"DELETE",{})).status,200);
assert.equal((await request(target.jar,"/api/posts/"+postIds[0],"DELETE",{})).status,404);
feed=(await request(member.jar,"/api/feed?tab=latest")).data.posts;
assert.ok(!feed.some(p=>p.id===postIds[0]));
assert.ok(feed.some(p=>p.id===postIds[1]));
const relation="/api/users/"+target.handle+"/relate";
assert.deepEqual((await request(member.jar,relation,"POST",{action:"mute"})).data,{muted:true});
assert.equal((await request(member.jar,"/api/users/"+target.handle)).data.profile.muted,true);
feed=(await request(member.jar,"/api/feed?tab=latest")).data.posts;
assert.ok(!feed.some(p=>p.author.handle===target.handle));
assert.deepEqual((await request(member.jar,relation,"POST",{action:"unmute"})).data,{muted:false});
assert.equal((await request(member.jar,"/api/users/"+target.handle)).data.profile.muted,false);
feed=(await request(member.jar,"/api/feed?tab=latest")).data.posts;
assert.ok(feed.some(p=>p.id===postIds[1]));

// Child-safety referrals use synthetic harmless text only, never actual abusive material.
const childReporter=await signup("safetyreporter");
const childTarget=await signup("safetytarget");
const sentinel="Synthetic restricted case body never previewed";
const childPost=await request(childTarget.jar,"/api/posts","POST",{body:sentinel});
assert.equal(childPost.status,201);
const childPostId=childPost.data.post.id;
assert.equal((await request(childReporter.jar,"/api/reports","POST",{targetType:"post",postId:childPostId,category:"child_safety",details:"Synthetic pasted details must not be retained"})).status,201);
assert.equal((await request(childReporter.jar,"/api/reports","POST",{targetType:"profile",handle:childTarget.handle,category:"child_safety"})).status,201);
assert.equal((await request(childReporter.jar,"/api/me","PATCH",{dmPolicy:"everyone"})).status,200);
assert.equal((await request(childTarget.jar,"/api/messages/"+childReporter.handle,"POST",{body:"Synthetic selected message never previewed"})).status,201);
const childMessage=(await request(childReporter.jar,"/api/messages/"+childTarget.handle)).data.messages.find(m=>m.body==="Synthetic selected message never previewed");
assert.ok(childMessage);
assert.equal((await request(childReporter.jar,"/api/reports","POST",{targetType:"message",messageId:childMessage.id,category:"child_safety",details:"Synthetic pasted details must not be retained"})).status,201);
const childOwner=await request(owner.jar,endpoint+"?category=child_safety&status=active&page=1");
assert.equal(childOwner.status,200);
assert.match(childOwner.cache,/no-store/);
assert.equal(childOwner.data.reports.length,3);
for(const item of childOwner.data.reports){
  assert.deepEqual(item.child_safety_case,{targetType:item.target_type});
  for(const field of ["post_body","post_id","media_id","media_mime","message_evidence","target_handle","pii_flags","moderator_note"])assert.equal(item[field],null,field);
  assert.equal(item.reporter_handle,"");
  assert.deepEqual(item.extra_photo_ids,[]);
  assert.deepEqual(item.post_edits,[]);
  assert.equal(item.details,"");
}
const ownerFirst=await request(owner.jar,endpoint+"?status=active&page=1");
assert.ok(ownerFirst.data.reports.slice(0,3).every(r=>r.category==="child_safety"));
const childMod=await request(moderator.jar,endpoint+"?category=child_safety&status=active&page=1");
assert.equal(childMod.status,200);
assert.deepEqual(childMod.data.reports,[]);
assert.equal(childOwner.data.counts.urgent-childMod.data.counts.urgent,3);
assert.equal(childOwner.data.counts.open-childMod.data.counts.open,3);
const childId=childOwner.data.reports[0].id;
assert.equal((await request(moderator.jar,endpoint+"/"+childId,"POST",{action:"review"})).status,404);
assert.equal((await request(owner.jar,endpoint+"/"+childId,"POST",{action:"review"})).status,200);
assert.equal((await request(owner.jar,endpoint+"/"+childId,"POST",{action:"dismiss",note:"Synthetic decision"})).status,409);
const childHistory=await request(childReporter.jar,"/api/reports");
assert.equal(childHistory.data.reports.length,3);
for(const item of childHistory.data.reports){
  assert.equal(item.category,"child_safety");
  assert.equal(item.post_body,null);
  assert.equal(item.details,"");
  assert.equal(item.moderator_note,null);
}
assert.doesNotMatch(JSON.stringify(childOwner.data),/Synthetic restricted case body|Synthetic selected message|Synthetic pasted details/);
assert.doesNotMatch(JSON.stringify(childHistory.data),/Synthetic restricted case body|Synthetic selected message|Synthetic pasted details/);

// Revoked staff access must immediately remove both reports and aggregate totals.
assert.equal((await request(owner.jar,"/api/admin/moderator","POST",{handle:moderator.handle,role:"user"})).status,200);
const revoked=await request(moderator.jar,endpoint);
assert.equal(revoked.status,403);
assert.ok(!revoked.data.reports && !revoked.data.counts);
console.log("Moderator access, priority sorting, filters, paging, human decisions, audit history and conflict protection passed.");
