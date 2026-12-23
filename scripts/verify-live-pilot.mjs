import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {readFile,writeFile} from "node:fs/promises";
import pg from "pg";
const base=process.env.BASE_URL??"http://127.0.0.1:3125";
const dburl=process.env.DATABASE_URL??"";
assert.equal(new URL(base).hostname,"127.0.0.1");assert.equal(new URL(dburl).hostname,"127.0.0.1");
assert.match(new URL(dburl).pathname,/giver_pilot_test$/);
assert.equal(process.env.GIVER_LIVE_PILOT_MODE,"mock");
const path=process.env.GIVER_LIVE_MOCK_PROVIDER_FILE;
assert.match(path,/^\/tmp\//);
const pool=new pg.Pool({connectionString:dburl});
let worker;
const startWorker=()=>{worker=spawn(process.execPath,["scripts/live-pilot-watchdog.mjs"],{env:process.env,stdio:["ignore","inherit","inherit"]});};
async function killWorker(){if(!worker)return;const p=worker;worker=undefined;if(p.exitCode!==null||p.signalCode!==null)return;const ended=new Promise(r=>p.once("exit",r));p.kill("SIGKILL");await ended;}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=25000){
 const end=Date.now()+timeout;
 while(Date.now()<end){const r=await fn();if(r)return r;await wait(300);}
 assert.fail("Timed out: "+label);
}
async function req(jar,path="/api/live-pilot",method="GET",body,csrf=true){
 const h=new Headers({origin:base,"sec-fetch-site":"same-origin"});
 if(jar.size)h.set("cookie",Array.from(jar,([k,v])=>k+"="+v).join("; "));
 if(method!=="GET"&&csrf)h.set("x-csrf-token",decodeURIComponent(jar.get("nl_csrf")??""));
 if(body){h.set("content-type","application/json");body=JSON.stringify(body);}
 const r=await fetch(base+path,{method,headers:h,body});
 for(const c of r.headers.getSetCookie()){const p=c.split(";")[0],i=p.indexOf("=");jar.set(p.slice(0,i),p.slice(i+1));}
 return {status:r.status,data:r.headers.get("content-type")?.includes("application/json")?await r.json():await r.text(),cache:r.headers.get("cache-control"),policy:r.headers.get("permissions-policy")};
}
async function signup(handle){
 const jar=new Map();assert.equal((await req(jar,"/api/me")).status,200);
 const r=await req(jar,"/api/auth/signup","POST",{handle,displayName:handle,email:handle+"@pilot.test",password:"TestPilot12345!"});
 assert.equal(r.status,200,JSON.stringify(r.data));return {handle,jar};
}
const action=(user,body,csrf=true)=>req(user.jar,"/api/live-pilot","POST",body,csrf);
const status=async user=>(await req(user.jar)).data;
const db=async(text,args=[]) => (await pool.query(text,args)).rows;
const current=async()=> (await db("select * from live_pilot_rooms where state<>'closed'"))[0];
const mock=async()=>JSON.parse(await readFile(path,"utf8"));
try{
 const owner=await signup("pilotowner"),host=await signup("pilothost"),v1=await signup("pilotviewer1"),v2=await signup("pilotviewer2");
 const devices=[v1,v2];
 for(let i=3;i<=6;i++)devices.push(await signup("pilotviewer"+i));
 assert.equal((await req(new Map())).status,401);
 assert.match((await req(owner.jar)).cache,/no-store/);
 assert.equal((await status(owner)).healthy,false);
 assert.equal((await action(owner,{action:"grant",handle:host.handle,adultVerified:false,hostAllowed:true})).status,400);
 assert.equal((await action(v1,{action:"grant",handle:host.handle,adultVerified:true,hostAllowed:true})).status,403);
 assert.equal((await action(owner,{action:"grant",handle:host.handle,adultVerified:true,hostAllowed:true},false)).status,403);
 assert.equal((await action(owner,{action:"grant",handle:host.handle,adultVerified:true,hostAllowed:true})).status,200);
 assert.equal((await action(host,{action:"accept",adult:false,consent:true})).status,403);
 assert.equal((await action(host,{action:"accept",adult:true,consent:true})).status,200);
 assert.equal((await action(host,{action:"start",minutes:10})).status,503);
 for(const v of devices){
  assert.equal((await action(owner,{action:"grant",handle:v.handle,adultVerified:true,hostAllowed:false})).status,200);
  assert.equal((await action(v,{action:"accept",adult:true,consent:true})).status,200);
 }
 startWorker();
 await until(async()=> (await status(host)).healthy,"worker heartbeat");
 assert.equal((await action(v1,{action:"start",minutes:10})).status,403);
 const starts=await Promise.all([action(host,{action:"start",minutes:10}),action(host,{action:"start",minutes:10})]);
 assert.deepEqual(starts.map(x=>x.status).sort(),[200,409]);
 const room=starts.find(x=>x.status===200).data.roomId;
 await until(async()=> (await status(host)).room?.id===room,"room opens");
 const joined=await action(host,{action:"join",roomId:room});assert.equal(joined.status,200,JSON.stringify(joined.data));assert.equal(joined.data.media.url,"mock-only");
 const claims=await Promise.all(devices.map(v=>action(v,{action:"join",roomId:room})));
 assert.equal(claims.filter(x=>x.status===200).length,5,JSON.stringify(claims));assert.equal(claims.filter(x=>x.status===409).length,1);
 const winner=devices[claims.findIndex(x=>x.status===200)];
 assert.equal((await action(winner,{action:"report",roomId:room,category:"harassment"})).status,200);
 assert.equal((await action(winner,{action:"report",roomId:room,category:"threats"})).status,200);
 assert.equal((await status(owner)).staffRoom.reports,1);assert.deepEqual((await status(owner)).staffRoom.categories,[{category:"harassment",n:1}]);
 const active=await current();assert.equal((await mock()).rooms[active.provider_room].capacity,6);
 // A block changes authorization mid-room: immediate API rejection, worker
 // revokes the actual mock media seat, no need for a web request to close it.
 assert.equal((await req(winner.jar,`/api/users/${host.handle}/relate`,"POST",{action:"block"})).status,200);
 assert.equal((await action(winner,{action:"heartbeat",roomId:room})).status,404);
 await until(async()=> (await mock()).rooms[active.provider_room].removed.length>0,"independent seat removal");
 const reserve=(await db("select sum(participant_minutes)::int as n from live_pilot_reservations"))[0].n;assert.equal(reserve,60);
 // Crash worker; after heartbeat expires admission is denied even if DB
 // room still reads open. Restart and force expiry to exercise watchdog.
 await killWorker();await until(async()=> !(await status(host)).healthy,"heartbeat becomes stale",18000);
 assert.equal((await action(host,{action:"heartbeat",roomId:room})).status,503);
 await db("update live_pilot_rooms set expires_at=clock_timestamp()-interval '1 second',created_at=clock_timestamp()-interval '2 minutes' where id=$1",[room]);
 // Inject provider ambiguity. Worker must quarantine and refuse any new start.
 const state=await mock();state.failClose=true;await writeFile(path,JSON.stringify(state));
 startWorker();await until(async()=> (await current())?.state==="quarantined","closure quarantined");
 assert.equal((await status(host)).healthy,false);
 assert.equal((await action(host,{action:"start",minutes:1})).status,503);
 const fixed=await mock();fixed.failClose=false;await writeFile(path,JSON.stringify(fixed));
 await until(async()=> !(await current()) && (await status(host)).healthy,"closure confirmed after retry");
 assert.equal(Object.keys((await mock()).rooms).length,0);
 assert.equal((await db("select sum(participant_minutes)::int n from live_pilot_reservations"))[0].n,60);
 assert.equal((await action(host,{action:"start",minutes:10})).status,429);
 const next=await action(host,{action:"start",minutes:5});assert.equal(next.status,200);
 await until(async()=> (await status(host)).room?.id===next.data.roomId,"second room opens");
 assert.equal((await action(owner,{action:"emergency"})).status,200);
 await until(async()=> !(await current()),"emergency closure");
 assert.equal((await status(host)).healthy,false);
 assert.equal((await action(host,{action:"start",minutes:1})).status,503);
 assert.equal((await action(owner,{action:"clearEmergency"})).status,200);
 await until(async()=> (await status(host)).healthy,"owner clear");
 const third=await action(host,{action:"start",minutes:1});assert.equal(third.status,200);
 await until(async()=> (await status(host)).room?.id===third.data.roomId,"third room opens");
 await killWorker();
 // Simulate interrupted create: provider room exists, durable claim was not
 // finalized. Recovery must quarantine, then delete; never issue new join.
 await db("update live_pilot_rooms set state='creating',claimed_at=clock_timestamp()-interval '20 seconds' where id=$1",[third.data.roomId]);
 startWorker();
 await until(async()=> !(await current()) && (await status(host)).healthy,"interrupted create cleanup");
 assert.equal(Object.keys((await mock()).rooms).length,0);
 assert.equal((await db("select sum(participant_minutes)::int n from live_pilot_reservations"))[0].n,96);
 assert.equal((await action(owner,{action:"revoke",handle:host.handle})).status,200);
 assert.equal((await action(host,{action:"start",minutes:1})).status,403);
 assert.equal((await action(v2,{action:"withdraw"})).status,200);
 assert.equal((await status(v2)).eligible,false);
 const page=await req(owner.jar,"/live-pilot");assert.equal(page.status,200);assert.match(page.policy,/camera=\(\)/);
 console.log("Postgres pilot: adult consent and grants, CSRF, no admission without watchdog, atomic cap and reserve, block seat revocation, crash/restart, quarantine on ambiguous close, emergency stop, protected mock-only page passed.");
}finally{await killWorker();await pool.end();}
