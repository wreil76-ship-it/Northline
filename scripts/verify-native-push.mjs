// Isolated local server; mock every HTTP/2 connection. No APNs credentials or actual sends.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

const dir = await mkdtemp(join(tmpdir(), "giver-push-test-"));
const inbox = join(dir, "mock-push.ndjson"), mock = join(dir, "mock.mjs");
const server = createServer();
await new Promise(done => server.listen(0, "127.0.0.1", done));
const port = server.address().port;
await new Promise(done => server.close(done));
const base = "http://127.0.0.1:" + port;
await writeFile(mock, `
import http2 from "node:http2";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { appendFileSync } from "node:fs";
http2.connect = function(host) {
  if (host !== "https://api.sandbox.push.apple.com") throw Error("Unexpected HTTP2 host");
  const connection = new EventEmitter();
  connection.destroy = () => {};
  connection.request = headers => {
    const stream = new EventEmitter();
    stream.close = () => stream.emit("close");
    stream.end = body => {
      appendFileSync(${JSON.stringify(inbox)}, JSON.stringify({ path: headers[":path"], topic: headers["apns-topic"], expiration: headers["apns-expiration"], body: JSON.parse(body) }) + "\\n");
      queueMicrotask(() => {
        stream.emit("response", {":status": 200});
        stream.emit("end");
        stream.emit("close");
      });
    };
    return stream;
  };
  return connection;
};
syncBuiltinESMExports();
`);
const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type:"pkcs8",format:"pem" });
const env = { ...process.env, NODE_ENV:"development", DATA_DIR:dir, NEXT_TELEMETRY_DISABLED:"1",
  GIVER_APNS_ENABLED: process.env.VERIFY_PUSH_DISABLED === "1" ? "0" : "1",
  GIVER_APNS_TEAM_ID:"AAAAAAAAAA", GIVER_APNS_KEY_ID:"BBBBBBBBBB", GIVER_APNS_PRIVATE_KEY:key, GIVER_APNS_ENV:"sandbox",
  NODE_OPTIONS:"--import=" + pathToFileURL(mock).href,
};
for (const name of ["DATABASE_URL","FLY_APP_NAME","CURSOR_APP_ID","TRUST_PROXY"]) delete env[name];
const next = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--port", String(port), "--hostname","127.0.0.1"], { env, stdio:["ignore","pipe","pipe"] });
let logs = "";
next.stdout.on("data", chunk => logs += chunk);
next.stderr.on("data", chunk => logs += chunk);
const sleep = ms => new Promise(done => setTimeout(done, ms));
async function sent() {
  try { return (await readFile(inbox,"utf8")).trim().split("\n").filter(Boolean).map(JSON.parse); }
  catch(error) { if (error.code === "ENOENT") return []; throw error; }
}
async function waitFor(n) {
  for(let i=0;i<100;i++){const list=await sent();if(list.length >= n) return list[n-1];await sleep(150);}
  throw Error("Expected local mock push was not recorded");
}
async function call(jar, path, method="GET", body, expected=200, origin=base) {
  const headers = { origin, "sec-fetch-site": origin === base ? "same-origin" : "cross-site", cookie: [...jar].map(pair=>pair.join("=")).join("; ") };
  if(method !== "GET" && jar.has("nl_csrf")) headers["x-csrf-token"] = decodeURIComponent(jar.get("nl_csrf"));
  if(body) headers["content-type"]="application/json";
  const r = await fetch(base+path,{method,headers,body:body&&JSON.stringify(body)});
  for(const c of r.headers.getSetCookie()){const pair=c.split(";")[0], i=pair.indexOf("=");jar.set(pair.slice(0,i),pair.slice(i+1));}
  const data = await r.json();
  assert.equal(r.status,expected,`${method} ${path}: expected ${expected}, got ${r.status}`);
  assert.match(r.headers.get("cache-control"),/no-store/);
  return data;
}
async function signup(handle) {
  const jar=new Map();
  const {recoveryCodes}=await call(jar,"/api/auth/signup","POST",{handle,displayName:handle,email:handle+"@giver.test",password:"LocalPush-Test123"});
  const {user}=await call(jar,"/api/me");
  return {jar,handle,id:user.id,recoveryCodes};
}
const token="ab".repeat(32), off={dm:false,reply:false,follower:false,radar:false};
const prefs=(member,flags,options={})=>({ ...flags, memberId:member.id, environment:"sandbox",token,...options });
const push=(member,flags,expected=200,options={})=>call(member.jar,"/api/push","POST",prefs(member,flags,options),expected);
const relate=(member,peer,action,expected=200)=>call(member.jar,"/api/users/"+peer.handle+"/relate","POST",{action},expected);
try {
  for(let i=0;i<120;i++){try{if((await fetch(base+"/api/health")).ok)break;}catch{} if(i===119)throw Error("Local server unavailable");await sleep(250);}
  await call(new Map(),"/api/push","GET",undefined,401);
  const receiver=await signup("pushreceiver"), sender=await signup("pushsender");
  const flags=await call(receiver.jar,"/api/push");
  assert.deepEqual(flags.preferences,off);
  if(process.env.VERIFY_PUSH_DISABLED==="1"){
    assert.equal(flags.available,false);
    await push(receiver,{...off,dm:true},503);
    await push(receiver,off);
    await call(receiver.jar,"/api/me","PATCH",{dmPolicy:"everyone"});
    await call(sender.jar,"/api/messages/"+receiver.handle,"POST",{body:"No alerts while disabled."},201);
    await sleep(300);assert.equal((await sent()).length,0);
  }else{
    assert.equal(flags.available,true);
    await call(receiver.jar,"/api/push","POST",prefs(receiver,{...off,dm:true}),403,"https://evil.example");
    await push(receiver,{...off,dm:true},400,{token:"bad"});
    await push(receiver,{...off,dm:true},400,{memberId:sender.id});
    await push(receiver,{...off,dm:true},503,{environment:"production"});
    await push(receiver,{...off,dm:true});
    assert.deepEqual((await call(receiver.jar,"/api/push")).preferences,{...off,dm:true});
    await push(sender,{...off,dm:true},409); // no stealing another active member's token
    await call(receiver.jar,"/api/me","PATCH",{dmPolicy:"everyone"});
    await call(sender.jar,"/api/messages/"+receiver.handle,"POST",{body:"PRIVATE_EXAMPLE_CONTENT"},201);
    const dm=await waitFor(1);
    assert.deepEqual(dm.body,{aps:{alert:{title:"Giv’er",body:"You have a new message."}},kind:"dm"});
    assert.equal(dm.topic,"ca.joingiver.app");assert.equal(dm.path,"/3/device/"+token);assert.equal(dm.expiration,"0");
    await call(sender.jar,"/api/messages/"+receiver.handle,"POST",{body:"Second local dm"},201);
    const root=(await call(receiver.jar,"/api/posts","POST",{body:"Test root"},201)).post;
    await call(sender.jar,"/api/posts","POST",{body:"Reply without opt-in",replyToId:root.id},201);
    await sleep(600);assert.equal((await sent()).length,1);
    await push(receiver,off); // unregister and clear throttle
    await push(receiver,{...off,reply:true});
    await relate(receiver,sender,"mute");
    await call(sender.jar,"/api/posts","POST",{body:"Muted",replyToId:root.id},201);
    await sleep(300);assert.equal((await sent()).length,1);
    await relate(receiver,sender,"unmute");
    await call(sender.jar,"/api/posts","POST",{body:"Visible reply",replyToId:root.id},201);
    assert.deepEqual((await waitFor(2)).body,{aps:{alert:{title:"Giv’er",body:"You have a new reply."}},kind:"reply"});
    await push(receiver,off);
    await push(receiver,{...off,follower:true});
    await relate(sender,receiver,"follow");
    assert.deepEqual((await waitFor(3)).body,{aps:{alert:{title:"Giv’er",body:"You have a new follower."}},kind:"follower"});
    await push(receiver,off);await push(receiver,{...off,follower:true});
    await relate(sender,receiver,"follow");
    await sleep(300);assert.equal((await sent()).length,3); // duplicate follow not a new alert
    await relate(sender,receiver,"unfollow");
    await relate(sender,receiver,"follow");
    await sleep(300);assert.equal((await sent()).length,3); // rapid re-follow does not produce another push
    await push(receiver,off);
    await push(receiver,{...off,radar:true});
    await relate(receiver,sender,"radar-on",403); // not following
    await relate(receiver,sender,"follow");
    await call(sender.jar,"/api/posts","POST",{body:"Before radar"},201);
    await sleep(400);assert.equal((await sent()).length,3);
    await relate(receiver,sender,"radar-on");
    await call(sender.jar,"/api/posts","POST",{body:"PRIVATE_RADAR_EXAMPLE"},201);
    assert.deepEqual((await waitFor(4)).body,{aps:{alert:{title:"Giv’er",body:"Someone on your radar has posted."}},kind:"radar"});
    await push(receiver,off);await push(receiver,{...off,radar:true});
    await relate(receiver,sender,"radar-off");
    await call(sender.jar,"/api/posts","POST",{body:"After radar turned off"},201);
    await sleep(400);assert.equal((await sent()).length,4);
    await relate(receiver,sender,"radar-on");
    await relate(receiver,sender,"mute");
    await call(sender.jar,"/api/posts","POST",{body:"After mute"},201);
    await sleep(400);assert.equal((await sent()).length,4);
    // Isolated Cabin participants with distinct mock tokens. A nested Cabin
    // reply alerts its immediate parent AND original thread author, deduped,
    // never the entire Cabin, never itself. Existing Home semantics stay direct-only.
    const cabinRoot=await signup("pushcabinroot"), cabinComment=await signup("pushcabincomment"),
      cabinActor=await signup("pushcabinactor"), cabinOther=await signup("pushcabinother");
    const cabinMembers=[cabinRoot,cabinComment,cabinActor,cabinOther];
    const cabinTokens=new Map(cabinMembers.map((member,index)=>[member.id,["bc","cd","de","ef"][index].repeat(32)]));
    const replyFlags={...off,reply:true};
    const cabinPush=(member,flags=replyFlags)=>push(member,flags,200,{token:cabinTokens.get(member.id)});
    async function resetCabinDevices(optedOut=[]) {
      for(const member of cabinMembers) {
        await cabinPush(member,off);
        if(!optedOut.includes(member))await cabinPush(member);
      }
    }
    for(const member of cabinMembers)await call(member.jar,"/api/cabins/hockey","POST");
    await resetCabinDevices();
    const cabinPost=async(member,body,replyToId)=> (await call(member.jar,replyToId?"/api/posts":"/api/cabins/hockey/posts","POST",{body,...(replyToId?{replyToId}:{})},201)).post;
    const exactGenericReply={aps:{alert:{title:"Giv’er",body:"You have a new reply."}},kind:"reply"};
    async function assertReplyRecipients(action,members) {
      const before=(await sent()).length;
      const post=await action();
      if(members.length)await waitFor(before+members.length);
      await sleep(500);
      const delivered=(await sent()).slice(before);
      assert.equal(delivered.length,members.length,"exact notification count; no unrelated member/self");
      assert.deepEqual(delivered.map(item=>item.path).sort(),members.map(member=>"/3/device/"+cabinTokens.get(member.id)).sort());
      for(const item of delivered) {
        assert.deepEqual(item.body,exactGenericReply,"generic notification must not expose Cabin, post, account, author or content");
        assert.equal(item.topic,"ca.joingiver.app");assert.equal(item.expiration,"0");
      }
      return post;
    }
    const cabinThread=await assertReplyRecipients(()=>cabinPost(cabinRoot,"Synthetic original Cabin discussion"),[]);
    const comment=await assertReplyRecipients(()=>cabinPost(cabinComment,"Synthetic direct Cabin reply",cabinThread.id),[cabinRoot]);
    await resetCabinDevices(); // deterministic per-device cooldown reset
    await assertReplyRecipients(()=>cabinPost(cabinActor,"Synthetic nested Cabin reply",comment.id),[cabinRoot,cabinComment]);
    await resetCabinDevices();
    await assertReplyRecipients(()=>cabinPost(cabinRoot,"Synthetic root author replies to comment",comment.id),[cabinComment]);
    await resetCabinDevices([cabinRoot]);
    await assertReplyRecipients(()=>cabinPost(cabinActor,"Synthetic Cabin root opted out",comment.id),[cabinComment]);
    await resetCabinDevices();
    await relate(cabinRoot,cabinActor,"mute");
    await assertReplyRecipients(()=>cabinPost(cabinActor,"Synthetic muted nested Cabin reply",comment.id),[cabinComment]);
    await relate(cabinRoot,cabinActor,"unmute");
    await resetCabinDevices();
    const homeRoot=(await call(cabinRoot.jar,"/api/posts","POST",{body:"Synthetic Home root"},201)).post;
    const homeComment=await assertReplyRecipients(async()=> (await call(cabinComment.jar,"/api/posts","POST",{body:"Synthetic direct Home reply",replyToId:homeRoot.id},201)).post,[cabinRoot]);
    await resetCabinDevices();
    await assertReplyRecipients(async()=> (await call(cabinActor.jar,"/api/posts","POST",{body:"Synthetic nested Home reply",replyToId:homeComment.id},201)).post,[cabinComment]);
    for(const member of cabinMembers)await cabinPush(member,off);
    await call(receiver.jar,"/api/auth/logout","POST",{});
    await call(receiver.jar,"/api/push","GET",undefined,401);
    await push(sender,{...off,dm:true}); // revoked token can now be rebound
    assert.equal((await call(sender.jar,"/api/push")).preferences.dm,true);
    assert(!(JSON.stringify(await call(sender.jar,"/api/export")).includes(token)));
    await call(new Map(),"/api/auth/reset","POST",{login:sender.handle,recoveryCode:sender.recoveryCodes[0],password:"UpdatedPush-Test123"});
    await call(sender.jar,"/api/push","GET",undefined,401);
    await call(receiver.jar,"/api/auth/login","POST",{login:receiver.handle,password:"LocalPush-Test123"});
    await push(receiver,{...off,dm:true}); // a reset also revokes the device
    assert.equal((await call(receiver.jar,"/api/push")).preferences.dm,true);
  }
  console.log("Native push checks passed: isolated mock; opt-in, same-origin, ownership, environment, preferences, content privacy, throttling, mute, dedup, Cabin root/parent recipients, Home direct-only, logout and reset.");
}catch(e){
  console.error(e.stack);console.error(logs.split("\n").filter(l=>/error|failed|ready/i.test(l) && !/BEGIN PRIVATE KEY|PRIVATE_EXAMPLE_CONTENT|giver\.test/.test(l)).slice(-15).join("\n"));process.exitCode=1;
}finally{
  next.kill("SIGTERM");await Promise.race([new Promise(done=>next.once("exit",done)),sleep(2500)]);if(next.exitCode===null)next.kill("SIGKILL");await rm(dir,{recursive:true,force:true});
}
