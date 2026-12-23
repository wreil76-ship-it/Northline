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
const dob=(years)=>{const d=new Date(); return new Date(Date.UTC(d.getUTCFullYear()-years, d.getUTCMonth(), Math.min(d.getUTCDate(),28))).toISOString().slice(0,10);};
async function signup(handle,birthDate,session=jar()) {
  await req(session,"/api/me");
  return {session,...await req(session,"/api/auth/signup","POST",{handle,displayName:handle,email:handle+"@example.invalid",password:PASSWORD,location:"Ontario",...(birthDate?{birthDate}:{})})};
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
if (phase === "rollback") {
  assert.equal((await req(jar(),"/api/age/policy")).data.enabled,false);
  const stillTeen=await login("legacyteen");
  assert.equal((await req(stillTeen,"/api/me")).data.user.agePolicy.access,"teen");
  for(const path of ["/api/feed","/api/messages","/api/discovery","/api/search?q=test","/api/avatars/youthowner","/api/media/00000000-0000-4000-8000-000000000000"]) assert.equal((await req(stillTeen,path)).status,403,path);
  assert.equal((await req(stillTeen,"/api/export")).status,200);
  assert.equal((await req(stillTeen,"/u/legacyadult/followers")).status,307);
  const oldAdult=await login("legacyadult");
  assert.equal((await req(oldAdult,"/api/feed")).status,200);
  assert.equal((await req(oldAdult,"/api/messages/legacyteen")).status,404);
  assert.equal((await req(oldAdult,"/api/users/legacyteen")).status,404);
  assert.equal((await req(oldAdult,"/api/users/legacyunknown")).status,404);
  const unknown=await login("legacyunknown");
  assert.equal((await req(unknown,"/api/feed")).status,403);
  assert.equal((await req(unknown,"/api/export")).status,200);
  assert.equal((await signup("pausedsignup")).status,503);
  console.log("Known minor and undeclared account restrictions persist during rollout pause; account controls preserved.");process.exit(0);
}
assert.equal((await req(jar(),"/api/age/policy")).data.enabled,true);
const under=await signup("underage",dob(11));
assert.equal(under.status,403);assert.equal((await req(under.session,"/api/me")).data.user,null);
assert.equal((await signup("missingdate")).status,422);
const adult=await login("youthowner","Local-isolated-owner-1A!");
assert.equal((await req(adult,"/api/me")).data.user.agePolicy.access,"declare");
assert.equal((await req(adult,"/api/age/declaration","POST",{birthDate:dob(35)})).data.agePolicy.access,"normal");
assert.equal((await req(adult,"/api/me")).data.user.isAdmin,true);
const reserved=await signup("unusedowner",dob(15));
assert.equal(reserved.status,409);
assert.equal(reserved.data.error,"That handle or email is already in use.");
assert.equal((await req(reserved.session,"/api/me")).data.user,null);
const teenager=await signup("youthteen",dob(15));assert.equal(teenager.status,200);
const teen=teenager.session;assert.equal(teenager.data.user.agePolicy.access,"teen");
assert.equal(teenager.data.user.visibility,"approved");
assert.equal(teenager.data.user.searchIndexable,false);
assert.equal(teenager.data.user.hideFollowLists,true);
assert.equal(teenager.data.user.dmPolicy,"off");
assert.equal(teenager.data.user.province,null);
assert.equal((await req(teen,"/api/age/declaration","POST",{birthDate:dob(40)})).status,409,"teen cannot immediately unlock adult");
const legacy=await login("legacyadult");
assert.equal((await req(legacy,"/api/feed")).status,403);
assert.equal((await req(legacy,"/api/export")).status,200);
assert.equal((await req(legacy,"/api/age/declaration","POST",{birthDate:dob(30)})).status,200);
assert.equal((await req(legacy,"/api/feed")).status,200);
assert.equal((await req(adult,"/api/admin/moderator","POST",{handle:"legacyadult",role:"moderator"})).status,200);
const reviewer=legacy;
assert.equal((await req(adult,"/api/users/legacyunknown")).status,404);
assert.equal((await req(adult,"/api/users/legacyunknown/relate","POST",{action:"block"})).status,404);
const legacyUnder=await login("legacyunder");
assert.equal((await req(legacyUnder,"/api/age/declaration","POST",{birthDate:dob(11)})).data.agePolicy.access,"ineligible");
assert.equal((await req(legacyUnder,"/api/feed")).status,403);
assert.equal((await req(legacyUnder,"/api/account","DELETE",{confirm:"legacyunder"})).status,200);
const legacyTeen=await login("legacyteen");
assert.equal((await req(legacyTeen,"/api/age/declaration","POST",{birthDate:dob(15)})).data.agePolicy.access,"teen");
assert.equal((await req(adult,"/api/users/legacyteen")).status,404);
assert.equal((await req(adult,"/api/users/youthteen")).status,404);
assert.equal((await req(adult,"/api/users/youthteen/relate","POST",{action:"follow"})).status,404);
assert.equal((await req(adult,"/api/messages/youthteen","POST",{body:"Synthetic message"})).status,404);
const adultFeed=await req(adult,"/api/feed");
assert(!JSON.stringify(adultFeed.data).includes("Earlier legacy post"));
const oldQuote=adultFeed.data.posts.find(post=>post.body==="Synthetic old quote");
assert(oldQuote?.quote?.unavailable===true);
assert.equal((await req(adult,"/api/messages/legacyteen")).status,404);
assert(!JSON.stringify((await req(legacy,"/api/messages")).data).includes("legacyteen"));
assert(!JSON.stringify((await req(legacy,"/api/export")).data).includes("legacyteen"));
assert.equal((await req(adult,"/api/users/youthteen/relate","POST",{action:"mute"})).status,404);
const searches=await req(adult,"/api/search?q=youthteen");
assert(!JSON.stringify(searches.data).includes("youthteen"));
const safe=await req(adult,"/api/posts","POST",{body:"Thanks to our community volunteers!"});
assert.equal(safe.status,201);
const unsafeLink=await req(adult,"/api/posts","POST",{body:"See https://example.com"});
assert.equal(unsafeLink.status,201);
const reply=await req(adult,"/api/posts","POST",{body:"Reply not suitable for the reviewed feed",replyToId:safe.data.post.id});
assert.equal(reply.status,201);
const quote=await req(adult,"/api/posts","POST",{body:"Quote not suitable for reviewed feed",quoteOfId:safe.data.post.id});
assert.equal(quote.status,201);
const imageForm = new FormData();
imageForm.set("file",new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==","base64")],{type:"image/png"}),"synthetic.png");
const upload = await fetch(BASE+"/api/media",{method:"POST",headers:{origin:BASE,"sec-fetch-site":"same-origin","x-csrf-token":decodeURIComponent(adult.get("nl_csrf")??""),cookie:[...adult].map(([k,v])=>k+"="+v).join("; ")},body:imageForm});
assert.equal(upload.status,201);
const imageId=(await upload.json()).id;
const attached=await req(adult,"/api/posts","POST",{body:"Synthetic harmless image",mediaId:imageId});assert.equal(attached.status,201);
assert.equal((await req(teen,"/api/media/"+imageId)).status,403);
assert.equal((await req(teen,"/api/media/"+imageId,"HEAD")).status,403);
for(const path of ["/api/feed","/api/search?q=community","/api/discovery","/api/trending",
  "/api/posts/"+safe.data.post.id,"/api/users/youthowner","/api/users/youthowner/followers","/api/messages",
  "/api/messages/youthowner","/api/push","/api/giphy/config?platform=ios",
  "/api/media/00000000-0000-4000-8000-000000000000","/api/avatars/youthowner","/api/youth/review","/api/notifications"]){
  assert.equal((await req(teen,path)).status,403,path+" must fail closed");
}
assert.equal((await req(teen,"/api/videos","POST",{})).status,403,"raw video route must deny too");
assert.equal((await req(teen,"/api/me","PATCH",{visibility:"public",dmPolicy:"everyone"})).status,403);
assert.equal((await req(teen,"/api/recovery-codes")).status,200);
assert.equal((await req(teen,"/api/recovery-codes","POST",{password:"incorrect-synthetic"})).status,401);
const ownCodes=await req(teen,"/api/recovery-codes","POST",{password:PASSWORD});assert.equal(ownCodes.status,200);assert.equal(ownCodes.data.recoveryCodes.length,8);
assert.equal((await req(teen,"/api/posts","POST",{body:"Could not publish"})).status,403);
assert.equal((await req(teen,"/api/youth/feed")).data.posts.length,0);
const queue=await req(reviewer,"/api/youth/review");assert.equal(queue.status,200);
const offered=queue.data.posts.find(p=>p.id===safe.data.post.id);assert(offered);
for(const item of [unsafeLink,reply,quote,attached]) assert(!queue.data.posts.some(p=>p.id===item.data.post.id));
assert.equal((await req(reviewer,"/api/youth/review","POST",{id:unsafeLink.data.post.id,digest:createHash("sha256").update(unsafeLink.data.post.body).digest("hex"),action:"approve",confirmReviewed:true})).status,409);
assert.equal((await req(reviewer,"/api/youth/review","POST",{id:offered.id,digest:offered.digest,action:"approve"})).status,400);
assert.equal((await req(adult,"/api/youth/review","POST",{id:offered.id,digest:offered.digest,action:"approve",confirmReviewed:true})).status,409,"own posts must not be approved");
assert.equal((await req(reviewer,"/api/youth/review","POST",{id:offered.id,digest:offered.digest,action:"approve",confirmReviewed:true})).status,200);
assert.equal((await req(adult,"/api/youth/review","POST",{id:offered.id,digest:offered.digest,action:"approve",confirmReviewed:true})).status,409,"own posts must not be approved");
const reviewed=await req(teen,"/api/youth/feed");
assert.equal(reviewed.status,200);assert.equal(reviewed.data.posts.length,1);
assert.deepEqual(Object.keys(reviewed.data.posts[0]).sort(),["approvedAt","body","id"]);
assert.equal(reviewed.data.posts[0].body,safe.data.post.body);
assert.equal((await req(adult,"/api/admin/moderator","POST",{handle:"legacyadult",role:"user"})).status,200);
assert.equal((await req(teen,"/api/youth/feed")).data.posts.length,0,"demoted reviewer no longer supplies approved content");
assert.equal((await req(adult,"/api/admin/moderator","POST",{handle:"legacyadult",role:"moderator"})).status,200);
assert.equal((await req(teen,"/api/youth/report","POST",{id:unsafeLink.data.post.id,action:"report",category:"spam"})).status,404);
assert.equal((await req(teen,"/api/youth/report","POST",{id:offered.id,action:"report",category:"spam"})).status,200);
assert.equal((await req(teen,"/api/youth/feed")).data.posts.length,0);
assert.equal((await req(teen,"/api/youth/report")).data.reports.length,1);
assert.equal((await req(reviewer,"/api/youth/review","POST",{id:offered.id,digest:offered.digest,action:"approve",confirmReviewed:true})).status,409);
const ownExport=await req(teen,"/api/export");
assert.equal(ownExport.status,200);
assert.equal(ownExport.data.profile.age_band,"teen");
assert(!JSON.stringify(ownExport.data).includes(dob(15)),"exact DOB must not be retained");
assert.equal((await req(teen,"/api/account","DELETE",{confirm:"youthteen"})).status,200);
console.log("Youth gate checks passed: legacy eligibility, under 13 denial, 13–17 privacy, cross-route restrictions, reviewed feed, private report, and deletion.");
