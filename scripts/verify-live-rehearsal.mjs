import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
const base=process.env.BASE_URL??"http://127.0.0.1:3124";
assert.ok(["localhost","127.0.0.1","[::1]"].includes(new URL(base).hostname),"Use isolated local server only");
const password=randomBytes(12).toString("base64url")+"A1!";
async function req(jar,path="/api/live",method="GET",body,csrf=true){
  const headers=new Headers({origin:base,"sec-fetch-site":"same-origin"});
  if(jar.size)headers.set("cookie",Array.from(jar,([k,v])=>`${k}=${v}`).join("; "));
  if(method!=="GET"&&csrf)headers.set("x-csrf-token",decodeURIComponent(jar.get("nl_csrf")??""));
  if(body){headers.set("content-type","application/json");body=JSON.stringify(body);}
  const res=await fetch(base+path,{method,headers,body});
  for(const c of res.headers.getSetCookie()){
    const pair=c.split(";")[0],i=pair.indexOf("=");jar.set(pair.slice(0,i),pair.slice(i+1));
  }
  const raw=await res.text();
  return {status:res.status,data:res.headers.get("content-type")?.includes("application/json")?JSON.parse(raw):raw,cache:res.headers.get("cache-control")};
}
async function signup(handle){
  const jar=new Map();
  assert.equal((await req(jar,"/api/me")).status,200);
  const r=await req(jar,"/api/auth/signup","POST",{handle,displayName:handle,email:handle+"@giver.test",password});
  assert.equal(r.status,200,JSON.stringify(r.data));
  return {handle,jar};
}
const owner=await signup("liveowner");
const broadcast=await signup("livebroadcaster");
const viewer=await signup("liveviewer");
const other=await signup("liveother");
const act=(a,body,csrf=true)=>req(a.jar,"/api/live","POST",body,csrf);
const status=a=>req(a.jar);
const s=await status(owner);
assert.match(s.cache,/no-store/);
assert.equal((await req(new Map())).status,401);
if(process.env.VERIFY_LIVE_DISABLED==="1"){
  assert.deepEqual(s.data,{available:false});
  assert.equal((await act(owner,{action:"start",title:"Not allowed",minutes:1})).status,503);
  console.log("Disabled rehearsal denies all simulated actions.");
  process.exit(0);
}
assert.equal(s.data.available,true,JSON.stringify(s.data));
assert.equal(s.data.mode,"simulation");
assert.equal(s.data.canApprove,true);
assert.equal((await status(viewer)).data.canApprove,false);
assert.equal((await act(viewer,{action:"approve",handle:broadcast.handle})).status,403);
assert.equal((await act(broadcast,{action:"start",title:"No approval",minutes:1})).status,403);
assert.equal((await act(owner,{action:"approve",handle:broadcast.handle},false)).status,403);
assert.equal((await act(owner,{action:"approve",handle:broadcast.handle})).status,200);
assert.equal((await act(broadcast,{action:"start",title:"Too long",minutes:100})).status,400);
const start=await Promise.all([act(broadcast,{action:"start",title:"Local test broadcast",minutes:1}),act(broadcast,{action:"start",title:"Another start",minutes:1})]);
assert.deepEqual(start.map(x=>x.status).sort(),[200,409]);
const id=start.find(x=>x.status===200).data.streamId;
const first=(await status(owner)).data;
assert.equal(first.reserves.day,1);
assert.equal(first.reserves.month,1);
assert.equal(first.reserves.storage,1);
assert.equal(first.streams[0].id,id);
assert.equal((await status(viewer)).data.reserves,undefined);
const claim=await Promise.all([act(viewer,{action:"join",streamId:id}),act(other,{action:"join",streamId:id})]);
assert.deepEqual(claim.map(x=>x.status).sort(),[200,409]);
const winner=claim[0].status===200?viewer:other;
const loser=winner===viewer?other:viewer;
assert.deepEqual(Object.keys(claim.find(x=>x.status===200).data.watch).sort(),["expiresAt","simulated"]);
assert.equal((await status(winner)).data.streams[0].watching,true);
assert.equal((await act(winner,{action:"join",streamId:id})).status,200);
assert.equal((await act(loser,{action:"stop",streamId:id})).status,404);
assert.equal((await act(loser,{action:"report",streamId:id,category:"harassment"})).status,200);
assert.equal((await act(loser,{action:"report",streamId:id,category:"threats"})).status,200);
const staff=(await status(owner)).data;
assert.equal(staff.moderation[0].reportCount,1);
assert.equal(Object.keys(staff.moderation[0]).sort().join(","),"handle,id,reportCount,title");
assert.deepEqual((await status(loser)).data.moderation,[]);
assert.equal((await req(winner.jar,`/api/users/${broadcast.handle}/relate`,"POST",{action:"block"})).status,200);
assert.deepEqual((await status(winner)).data.streams,[]);
assert.equal((await act(winner,{action:"join",streamId:id})).status,404);
assert.equal((await act(loser,{action:"join",streamId:id})).status,200);
assert.equal((await act(owner,{action:"stop",streamId:id})).status,200);
assert.deepEqual((await status(loser)).data.streams,[]);
assert.equal((await act(loser,{action:"join",streamId:id})).status,404);
assert.equal((await status(owner)).data.reserves.day,1,"Stopping cannot refund reserve");
const second=await act(broadcast,{action:"start",title:"Another rehearsal",minutes:1});
assert.equal(second.status,200,JSON.stringify(second.data));
assert.equal((await act(owner,{action:"revoke",handle:broadcast.handle})).status,200);
assert.deepEqual((await status(loser)).data.streams,[]);
assert.equal((await act(broadcast,{action:"start",title:"Revoked broadcaster",minutes:1})).status,403);
assert.equal((await act(owner,{action:"approve",handle:broadcast.handle})).status,200);
assert.equal((await act(broadcast,{action:"start",title:"Budget exhausted",minutes:1})).status,429);
assert.equal((await status(owner)).data.reserves.day,2);
const page=await req(owner.jar,"/live");
assert.equal(page.status,200);
assert.equal(typeof page.data,"string");
console.log("Rehearsal API: owner approvals, CSRF, concurrent start and seat admission, private reports, block, stop/revoke, nonrefundable minute cap, and disabled no-spend flow passed.");
