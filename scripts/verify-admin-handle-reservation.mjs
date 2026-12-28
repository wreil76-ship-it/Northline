import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
const base = process.env.BASE_URL ?? "http://127.0.0.1:3139";
assert.equal(new URL(base).hostname,"127.0.0.1");
assert.equal(new URL(base).protocol,"http:");
const owner = "syntheticowner";
const reserved = "unusedowner";
const ownerPassword = "Local-isolated-owner-1A!";
const password = randomBytes(12).toString("base64url")+"A1";
const session = () => new Map();
async function call(jar,path,method="GET",body) {
  const headers = {origin:base,"sec-fetch-site":"same-origin","content-type":"application/json",
    cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),
    "x-csrf-token":decodeURIComponent(jar.get("nl_csrf")??"")};
  const res=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  for(const cookie of res.headers.getSetCookie()) {
    const part=cookie.split(";")[0],eq=part.indexOf("=");
    jar.set(part.slice(0,eq),part.slice(eq+1));
  }
  const raw=await res.text();
  return {status:res.status,data:JSON.parse(raw),raw,cache:res.headers.get("cache-control")};
}
const ownerJar=session();
assert.equal((await call(ownerJar,"/api/auth/login","POST",{login:owner,password:ownerPassword})).status,200);
assert.equal((await call(ownerJar,"/api/me")).data.user.isAdmin,true);
assert.equal((await call(ownerJar,"/api/admin/overview")).status,200);
const loginId=(await call(ownerJar,"/api/me")).data.user.id;
const normal=session(), duplicate=session();
async function signup(jar,handle,email) {
  return call(jar,"/api/auth/signup","POST",{handle,displayName:"Synthetic QA",email,password,role:"moderator",isAdmin:true});
}
const first=await signup(normal,"ordinarymember","ordinarymember@giver.test");
assert.equal(first.status,200,first.raw);
assert.equal((await call(normal,"/api/me")).data.user.isAdmin,false);
const taken=await signup(duplicate,"ordinarymember","duplicate@giver.test");
assert.equal(taken.status,409);
for(const handle of [reserved,reserved.toUpperCase(),"  "+owner.toUpperCase()+"  "]) {
  const jar=session(), denied=await signup(jar,handle,"claim"+randomBytes(4).toString("hex")+"@giver.test");
  assert.equal(denied.status,409,denied.raw);
  assert.deepEqual(denied.data,taken.data);
  assert.match(denied.cache,/no-store/);
  assert.equal((await call(jar,"/api/me")).data.user,null);
}
assert.equal((await call(normal,"/api/me","PATCH",{displayName:"Synthetic QA",handle:reserved,role:"moderator",isAdmin:true})).status,200);
const account=await call(normal,"/api/me");
assert.equal(account.data.user.handle,"ordinarymember");
assert.equal(account.data.user.isAdmin,false);
assert.ok(!account.raw.includes(reserved));
assert.equal((await call(normal,"/api/admin/overview")).status,403);
const exp=await call(normal,"/api/export");
assert.equal(exp.status,200);
assert.ok(!exp.raw.includes(reserved));
assert.ok(!exp.raw.includes("ADMIN_HANDLES"));
// Existing owner ID and access remain unchanged, then synthetic owner can delete normally.
assert.equal((await call(ownerJar,"/api/me")).data.user.id,loginId);
assert.equal((await call(ownerJar,"/api/account","DELETE",{password:ownerPassword,confirmed:true})).status,200);
assert.equal((await call(ownerJar,"/api/me")).data.user,null);
const reclaim=await signup(session(),owner.toUpperCase(),"reclaim@giver.test");
assert.equal(reclaim.status,409,reclaim.raw);
assert.deepEqual(reclaim.data,taken.data);
assert.equal((await call(normal,"/api/account","DELETE",{password,confirmed:true})).status,200);
assert.equal((await signup(session(),"ordinarymember","newmember@giver.test")).status,200);
console.log("Reserved configured handles reject case-insensitive public signup; original synthetic owner privileges, account deletion, ordinary reuse and API non-disclosure verified.");
