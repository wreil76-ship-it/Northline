import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createLiveKitBuildControl,newLiveKitRoomName } from "../src/lib/livekit-build-control.ts";

const key="test_key_not_real",secret="x".repeat(48),identityKey="y".repeat(48);
const credentials={url:"wss://test-project.livekit.cloud",key,secret,identityKey};
const policy={plan:"Build",hardCapVerified:true,autoCreateDisabled:true,dedicatedMediaProject:true,noRecordingOrAgents:true};
let now=Date.UTC(2026,11,23,2,0,0),open=false,failDelete=false,wrongCapacity=false,failRemove=false;
const calls=[];
function token(t){
  const [header,payload,sig]=t.split(".");
  assert.equal(createHmac("sha256",secret).update(header+"."+payload).digest("base64url"),sig);
  assert.deepEqual(JSON.parse(Buffer.from(header,"base64url").toString()),{alg:"HS256",typ:"JWT"});
  const value=JSON.parse(Buffer.from(payload,"base64url").toString());
  assert.equal(value.iss,key);return value;
}
const room=newLiveKitRoomName();
const transport=async(url,init)=>{
  assert.match(url,/^https:\/\/test-project\.livekit\.cloud\/twirp\/livekit\.RoomService\/[A-Za-z]+$/);
  assert.equal(init.method,"POST");assert.equal(init.redirect,"error");
  const body=JSON.parse(init.body), decoded=token(init.headers.Authorization.slice(7));
  const method=url.split("/").at(-1);calls.push({method,body,grant:decoded.video});
  let result={};
  if(method==="CreateRoom"){
    assert.deepEqual(decoded.video,{roomCreate:true});
    assert.deepEqual(body,{name:room,empty_timeout:30,departure_timeout:10,max_participants:6});
    open=true;result={name:room,maxParticipants:wrongCapacity?7:6};
  }else if(method==="ListRooms"){
    assert.deepEqual(decoded.video,{roomList:true});assert.deepEqual(body,{names:[room]});
    result={rooms:open?[{name:room}]:[]};
  }else if(method==="DeleteRoom"){
    assert.deepEqual(decoded.video,{roomCreate:true});
    if(failDelete)return Response.json({code:"unavailable"},{status:503});
    open=false;
  }else if(method==="RemoveParticipant"){
    assert.deepEqual(decoded.video,{roomAdmin:true,room});
    assert.equal(body.revoke_token_ts,Math.floor(now/1000)+5);
    if(failRemove)return Response.json({code:"unavailable"},{status:503});
  }else if(method==="ListParticipants"){
    assert.deepEqual(decoded.video,{roomAdmin:true,room});
    result={participants:[]};
  }else assert.fail("Unexpected provider operation.");
  return Response.json(result);
};
for(const bad of [{...policy,plan:"Ship"},{...policy,autoCreateDisabled:false},{...policy,hardCapVerified:false},{...policy,noRecordingOrAgents:false}]){
  assert.throws(()=>createLiveKitBuildControl(credentials,bad,transport));
}
for(const url of ["https://test-project.livekit.cloud","wss://evil.example","wss://test-project.livekit.cloud.evil.com","wss://user:password@test-project.livekit.cloud","wss://test-project.livekit.cloud/path"]){
  assert.throws(()=>createLiveKitBuildControl({...credentials,url},policy,transport));
}
const adapter=createLiveKitBuildControl(credentials,policy,transport,()=>now);
assert.equal(calls.length,0);
const door={room,deadlineMs:now+600_000,watchdogConfirmedAtMs:now,viewerLimit:5};
for(const bad of [{...door,deadlineMs:now+600_001},{...door,watchdogConfirmedAtMs:now-20_001},{...door,viewerLimit:6}]){
  await assert.rejects(()=>adapter.openRoom(bad));
}
assert.equal(calls.length,0);
assert.deepEqual(await adapter.openRoom(door),{room,maxParticipants:6});
const user="12345678-1234-1234-1234-123456789012";
const vt=token(adapter.issueJoin(door,"viewer",user,now+30_000).token);
assert.equal(vt.exp-vt.nbf,20);
assert.match(vt.sub,/^seat-[a-f0-9]{64}$/);
assert.notEqual(vt.sub,user);
assert.equal(vt.video.room,room);
for(const x of ["roomCreate","roomList","roomAdmin","roomRecord","ingressAdmin","canPublish","canPublishData","canUpdateOwnMetadata"])assert.equal(vt.video[x],false);
assert.equal(vt.video.canSubscribe,true);
const bt=token(adapter.issueJoin(door,"broadcaster",user,now+5_000).token);
assert.notEqual(bt.sub,vt.sub);
assert.equal(bt.exp-bt.nbf,5);
assert.deepEqual(bt.video.canPublishSources,["camera","microphone"]);
assert.equal(bt.video.canPublish,true);assert.equal(bt.video.canSubscribe,false);
assert.notEqual(adapter.opaqueIdentity(newLiveKitRoomName(),"viewer",user),vt.sub);
assert.throws(()=>adapter.issueJoin(door,"viewer","wayne@example.org",now+30_000));
assert.throws(()=>adapter.issueJoin(door,"viewer",user,door.deadlineMs+1));
now+=5000;
assert.throws(()=>adapter.issueJoin(door,"viewer",user,now));
await adapter.removeSeat(room,vt.sub);
failRemove=true;
await assert.rejects(()=>adapter.removeSeat(room,vt.sub));
failDelete=true;
await assert.rejects(()=>adapter.closeRoom(room),/closure not confirmed/);
failDelete=false;
assert.deepEqual(await adapter.closeRoom(room),{closed:true});
assert.deepEqual(await adapter.closeRoom(room),{closed:true});
wrongCapacity=true;
await assert.rejects(()=>adapter.openRoom(door),/capacity not confirmed/);
assert.equal(open,false);
assert.equal(calls.some(x=>Object.keys(x.body).some(k=>["metadata","agents","egress","recording"].includes(k))),false);
console.log("Mock LiveKit Build: verified room cap, strict publisher/viewer grants, opaque IDs, short tokens, watchdog gating, explicit revoke cutoff, verified stop and failure behavior. No external calls.");
