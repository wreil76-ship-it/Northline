import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdir, readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { hashPassword } from "../src/lib/crypto.ts";
const ownerPassword = "Local-isolated-owner-1A!";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3121";
const scenario = process.argv[3] ?? process.argv[2];
assert.ok(["full","partial"].includes(scenario));
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname));
const seedCount = scenario === "full" ? 102 : 97;
const fixture = "foundertestfixture";

if (process.argv[2] === "prepare") {
  // Must be a newly created, isolated temp directory; never production.
  assert.ok(process.env.DATA_DIR?.startsWith("/tmp/"));
  assert.equal(process.env.DATABASE_URL ?? "", "");
  const root=path.join(process.env.DATA_DIR,"db");
  await mkdir(root,{recursive:true});
  assert.deepEqual(await readdir(root),[]);
  const db=new PGlite(root);
  await db.exec("create table schema_migrations(name text primary key)");
  for (const file of (await readdir("migrations")).filter(f=>f.endsWith(".sql")).sort()) {
    await db.exec(await readFile("migrations/"+file,"utf8"));
    await db.query("insert into schema_migrations(name) values($1)",[file]);
  }
  // Every legacy account shares one timestamp, so IDs decide the boundary.
  for(let i=1;i<=seedCount;i++) {
    const handle="founderlegacy"+String(i).padStart(3,"0");
    const id="10000000-0000-4000-8000-"+String(i).padStart(12,"0");
    await db.query("insert into users(id,handle,display_name,email,password_hash,created_at) values($1,$2,$2,$3,'synthetic-unusable','2026-01-01T00:00:00Z')",[id,handle,handle+"@giver.test"]);
  }
  await db.query("insert into users(id,handle,display_name,email,password_hash,created_at) values('00000000-0000-4000-8000-000000000001',$1,$1,$2,'synthetic-unusable','2026-01-01T00:00:00Z')",[fixture,fixture+"@giver.test"]);
  await db.query("insert into users(handle,display_name,email,password_hash) values($1,$1,$2,$3)",["founderowner","founderowner@giver.test",await hashPassword(ownerPassword)]);
  await db.close();
  console.log("Prepared isolated "+scenario+" legacy cohort.");
  process.exit(0);
}

const password=randomBytes(12).toString("base64url")+"A1";
async function request(jar,route,method="GET",body) {
  const res=await fetch(base+route,{
    method,headers:{origin:base,"sec-fetch-site":"same-origin","content-type":"application/json",
      cookie:[...jar].map(([k,v])=>k+"="+v).join("; "),
      "x-csrf-token":decodeURIComponent(jar.get("nl_csrf")??"")
    },body:body===undefined?undefined:JSON.stringify(body)
  });
  for(const cookie of res.headers.getSetCookie()){
    const pair=cookie.split(";")[0],eq=pair.indexOf("=");
    jar.set(pair.slice(0,eq),pair.slice(eq+1));
  }
  const raw=await res.text();
  return {status:res.status,data:res.headers.get("content-type")?.includes("application/json")?JSON.parse(raw):raw,cache:res.headers.get("cache-control")};
}
async function signup(handle) {
  const jar=new Map();
  const r=await request(jar,"/api/auth/signup","POST",{
    handle,displayName:handle,email:handle+"@giver.test",password,
    founderBadge:true, founder_badge:true, role:"moderator",
  });
  assert.equal(r.status,200,JSON.stringify(r.data));
  assert.equal(r.data.user.role,"user");
  return {jar,handle,id:r.data.user.id,founder:r.data.user.founderBadge};
}
const ownerJar = new Map();
const ownerLogin = await request(ownerJar, "/api/auth/login", "POST", {login:"founderowner",password:ownerPassword});
assert.equal(ownerLogin.status,200);
const owner = {jar:ownerJar,handle:"founderowner",id:ownerLogin.data.user.id,founder:ownerLogin.data.user.founderBadge};
assert.equal(owner.founder,false,"Unactivated cohort must never issue badges");
const activation="/api/admin/founder-badges";
const payload={confirm:"ACTIVATE FIRST 100",cohort:"existing-members-at-activation",excludeHandles:[fixture]};
assert.equal((await request(new Map(),activation)).status,401);
assert.equal((await request(owner.jar,activation)).data.initialized,false);
assert.equal((await request(owner.jar,activation,"POST",{...payload,confirm:"wrong"})).status,400);
assert.equal((await request(owner.jar,activation,"POST",{...payload,excludeHandles:["notarealfixture"]})).status,400);
assert.equal((await request(owner.jar,activation)).data.initialized,false);
assert.equal((await request(owner.jar,activation,"POST",payload)).status,200);
const state=(await request(owner.jar,activation)).data;
assert.deepEqual(state,{initialized:true,slotsClaimed:scenario==="full"?100:98,available:scenario==="full"?0:2});
assert.equal((await request(owner.jar,activation,"POST",payload)).status,409);

async function profile(viewer,handle) {
  const res=await request(viewer.jar,"/api/users/"+handle);
  assert.equal(res.status,200);
  assert.match(res.cache,/no-store/);
  return res.data.profile;
}
assert.equal((await profile(owner,fixture)).founderBadge,false);
assert.equal((await profile(owner,"founderlegacy001")).founderBadge,true);
assert.equal((await profile(owner,"founderlegacy097")).founderBadge,true);
if(scenario==="full") {
  assert.equal((await profile(owner,"founderlegacy100")).founderBadge,true);
  assert.equal((await profile(owner,"founderlegacy101")).founderBadge,false);
  assert.equal((await profile(owner,"founderlegacy102")).founderBadge,false);
  assert.equal((await profile(owner,owner.handle)).founderBadge,false);
  const late=await signup("founderlate");
  assert.equal(late.founder,false);
  console.log("Stable legacy timestamp/UUID ordering, fixture exclusion and full-cohort permanence passed.");
  process.exit(0);
}

assert.equal((await request(owner.jar,"/api/me")).data.user.founderBadge,true);
const members=await Promise.all(Array.from({length:5},(_,i)=>signup("foundernew"+i)));
assert.equal(members.filter(m=>m.founder).length,2);
assert.deepEqual((await request(owner.jar,activation)).data,{initialized:true,slotsClaimed:100,available:0});
for(const m of members) assert.equal((await request(m.jar,"/api/me")).data.user.founderBadge,m.founder);
const [first,second]=members.filter(m=>m.founder);
const [late]=members.filter(m=>!m.founder);
assert.equal((await request(late.jar,activation)).status,403);
assert.equal((await request(late.jar,activation,"POST",payload)).status,403);
assert.equal((await request(late.jar,"/api/me","PATCH",{displayName:"renamed founder candidate",founderBadge:true,founder_badge:true})).status,200);
assert.equal((await request(late.jar,"/api/me")).data.user.founderBadge,false);

const post=await request(owner.jar,"/api/posts","POST",{body:"Founder launch synthetic post"});
assert.equal(post.status,201);
assert.equal(post.data.post.author.founderBadge,true);
const quote=await request(late.jar,"/api/posts","POST",{body:"Synthetic quote",quoteOfId:post.data.post.id});
assert.equal(quote.status,201);
assert.equal(quote.data.post.author.founderBadge,false);
assert.equal(quote.data.post.quote.authorFounderBadge,true);
const search=await request(late.jar,"/api/search?q=founderowner");
assert.equal(search.data.people.find(p=>p.handle===owner.handle).founderBadge,true);
assert.doesNotMatch(JSON.stringify(search.data.people),/founder_badge|slotsClaimed|@giver\.test/);
const feed=await request(late.jar,"/api/feed?tab=latest");
assert.ok(feed.data.posts.some(p=>p.id===post.data.post.id&&p.author.founderBadge===true));

assert.equal((await request(late.jar,"/api/users/"+owner.handle+"/relate","POST",{action:"follow"})).status,200);
const following=await request(late.jar,"/api/users/"+late.handle+"/following");
assert.equal(following.data.members.find(m=>m.handle===owner.handle).founderBadge,true);
// Actual server-rendered member list entry point includes the visible badge.
const listPage=await request(late.jar,"/u/"+late.handle+"/following");
assert.equal(listPage.status,200);
assert.match(listPage.data,/founder-badge/);
assert.match(listPage.data,/1st 100 founding member/);

assert.equal((await request(owner.jar,"/api/me","PATCH",{visibility:"approved"})).status,200);
const outsider=members.filter(m=>!m.founder&&m!==late)[0];
const redacted=await request(outsider.jar,"/api/posts/"+quote.data.post.id);
assert.equal(redacted.status,200);
assert.equal(redacted.data.post.quote.unavailable,true);
assert.equal(redacted.data.post.quote.authorFounderBadge,false,"Privacy redaction must remove founder status with hidden identity");

assert.equal((await request(first.jar,"/api/account","DELETE",{password,confirmed:true})).status,200);
assert.equal((await request(owner.jar,"/api/admin/suspend","POST",{handle:second.handle,suspended:true})).status,200);
assert.equal((await request(owner.jar,activation)).data.slotsClaimed,100);
const newMember=await signup("founderafterdelete");
assert.equal(newMember.founder,false,"Deletion or suspension must never release a founder slot");
assert.equal((await request(owner.jar,"/api/admin/suspend","POST",{handle:second.handle,suspended:false})).status,200);
assert.equal((await profile(owner,second.handle)).founderBadge,true,"Unsuspension must preserve original award");
assert.equal((await request(owner.jar,activation)).data.available,0);
console.log("Founder gate, simultaneous last slots, protected writes, UI/API display, quote privacy and permanent claims passed.");
