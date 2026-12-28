import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
assert.equal(new URL(BASE).hostname, "127.0.0.1");
const PASSWORD = process.env.VERIFY_YOUTH_SECRET;
assert(PASSWORD && PASSWORD.length >= 12, "isolated test account password required");
function jar() { return new Map(); }
async function req(session,path,method="GET",body) {
  const headers=new Headers({origin:BASE,"sec-fetch-site":"same-origin"});
  if(session.size)headers.set("cookie",[...session].map(([k,v])=>k+"="+v).join("; "));
  if(method!=="GET"&&method!=="HEAD")headers.set("x-csrf-token",decodeURIComponent(session.get("nl_csrf")??""));
  if(body!==undefined)headers.set("content-type","application/json");
  const res=await fetch(BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"manual"});
  for(const raw of res.headers.getSetCookie()){const pair=raw.split(";")[0],eq=pair.indexOf("=");if(eq>0)session.set(pair.slice(0,eq),pair.slice(eq+1));}
  const text=await res.text();let data;try{data=JSON.parse(text)}catch{data=text}
  return {status:res.status,data};
}
async function signup(handle,eligibility,session=jar()) {
  await req(session,"/api/me");
  return {session,...await req(session,"/api/auth/signup","POST",{handle,displayName:handle,email:handle+"@example.invalid",password:PASSWORD,location:"Ontario",...(eligibility?{eligibility}:{})})};
}
async function login(handle,password=PASSWORD) {
  const session=jar();await req(session,"/api/me");
  assert.equal((await req(session,"/api/auth/login","POST",{login:handle,password})).status,200);
  return session;
}
const phase=process.argv[2];
if(phase==="seed"){
  assert.equal((await req(jar(),"/api/age/policy")).data.enabled,false);
  for(const handle of ["legacyadult","legacyunder","legacyteen","legacyunknown"]) {
    const created=await signup(handle);
    assert.equal(created.status,200,"flag off must preserve old signup");
    assert.equal(created.data.user.agePolicy.enabled,false);
    assert.equal((await req(created.session,"/api/feed")).status,200);
  }
  // Former public account has content before declaration; must not leak after
  // declaring as a teenager. No deletion of its prior content.
  const legacy=await login("legacyteen");
  const prior=await req(legacy,"/api/posts","POST",{body:"Earlier legacy post"}); assert.equal(prior.status,201);
  assert.equal((await req(legacy,"/api/me","PATCH",{dmPolicy:"everyone"})).status,200);
  const oldAdult=await login("legacyadult");
  assert.equal((await req(oldAdult,"/api/posts","POST",{body:"Synthetic old quote",quoteOfId:prior.data.post.id})).status,201);
  assert.equal((await req(oldAdult,"/api/messages/legacyteen","POST",{body:"Synthetic earlier DM"})).status,201);
  console.log("flag-off legacy signups and browsing preserved"); process.exit(0);
}

if(phase==="rollback"){
 const minor=await login("legacyteen"),adult=await login("legacyadult"),unknown=await login("legacyunknown");
 assert.equal((await req(minor,"/api/me")).data.user.agePolicy.access,"ineligible");
 for(const user of [minor,unknown]){
   assert.equal((await req(user,"/api/feed")).status,403);
   assert.equal((await req(user,"/api/export")).status,200);
 }
 assert.equal((await req(adult,"/api/feed")).status,200);
 assert.equal((await req(adult,"/api/users/legacyteen")).status,404);
 assert.equal((await signup("pausedsignup","adult")).status,503);
 console.log("Rollback retains existing restrictions and pauses enrollment.");process.exit(0);
}
assert.equal((await req(jar(),"/api/age/policy")).data.enabled,true);
for(const [name,eligibility,status] of [["underage","ineligible",403],["missingchoice",undefined,422]]){
 const result=await signup(name,eligibility);assert.equal(result.status,status);
 assert.equal((await req(result.session,"/api/me")).data.user,null);
}
const adult=await login("youthowner","Local-isolated-owner-1A!");
assert.equal((await req(adult,"/api/feed")).status,403);
assert.equal((await req(adult,"/api/age/declaration","POST",{eligibility:true})).status,422);
assert.equal((await req(adult,"/api/age/declaration","POST",{eligibility:"adult"})).data.agePolicy.access,"normal");
assert.equal((await req(adult,"/api/me")).data.user.isAdmin,true);
const reserved=await signup("unusedowner","adult");assert.equal(reserved.status,409);
assert.equal(reserved.data.error,"That handle or email is already in use.");
const created=await signup("newadult","adult");assert.equal(created.status,200);
assert.equal(created.data.user.agePolicy.access,"normal");
const legacy=await login("legacyadult");assert.equal((await req(legacy,"/api/feed")).status,403);
assert.equal((await req(legacy,"/api/age/declaration","POST",{eligibility:"adult"})).status,200);
const minor=await login("legacyteen");
assert.equal((await req(minor,"/api/age/declaration","POST",{eligibility:"ineligible"})).data.agePolicy.access,"ineligible");
assert.equal((await req(minor,"/api/age/declaration","POST",{eligibility:"adult"})).status,409);
assert.equal((await req(adult,"/api/users/legacyteen")).status,404);
assert.equal((await req(adult,"/api/users/legacyunknown")).status,404);
assert.equal((await req(adult,"/api/messages/legacyteen")).status,404);
assert(!JSON.stringify((await req(legacy,"/api/feed")).data).includes("Earlier legacy post"));
assert(!JSON.stringify((await req(legacy,"/api/export")).data).includes("legacyteen"));
for(const path of ["/api/feed","/api/messages","/api/discovery","/api/search?q=test","/api/avatars/youthowner","/api/media/00000000-0000-4000-8000-000000000000","/api/notifications","/api/admin","/api/giphy/config?platform=ios","/api/users/youthowner","/api/users/youthowner/followers"]){
 assert.equal((await req(minor,path)).status,403,path);
}
assert.equal((await req(minor,"/api/videos","POST",{})).status,403);
assert.equal((await req(minor,"/api/posts","POST",{body:"not allowed"})).status,403);
assert.equal((await req(minor,"/api/me","PATCH",{visibility:"public"})).status,403);
assert.equal((await req(minor,"/messages")).status,307);
const own=await req(minor,"/api/export");assert.equal(own.status,200);
assert.equal(own.data.profile.age_band,"ineligible");assert(own.data.profile.age_declared_at);
assert(!JSON.stringify(own.data).includes("Synthetic earlier DM"));
assert.equal((await req(minor,"/api/recovery-codes")).status,200);
assert.equal((await req(minor,"/api/recovery-codes","POST",{password:PASSWORD})).status,200);
const del=await login("legacyunder");await req(del,"/api/age/declaration","POST",{eligibility:"ineligible"});
assert.equal((await req(del,"/api/account","DELETE",{password:PASSWORD,confirmed:true})).status,200);
assert.equal((await req(del,"/api/me")).data.user,null);
console.log("Adults-only server gate: old-client denial, private declaration, no profile or DM exposure, recovery/export/deletion and owner reservation.");
