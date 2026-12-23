import pg from "pg";
import {randomUUID} from "node:crypto";
import {readFile,writeFile,rename} from "node:fs/promises";
import {pilotMode} from "../src/lib/live-pilot-mode.ts";
import {watchdogTick} from "../src/lib/live-pilot-core.ts";
import {createLiveKitBuildControl} from "../src/lib/livekit-build-control.ts";

const mode=pilotMode();
if(!mode){console.error("Live pilot watchdog disabled.");process.exit(1);}
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:2,connectionTimeoutMillis:3000});
const id=randomUUID();
let done=false;
for(const signal of ["SIGINT","SIGTERM"])process.on(signal,()=>{done=true;});
async function tx(cb){
 const client=await pool.connect();
 try{
  await client.query("begin");
  await client.query("set local lock_timeout='3s'");
  const result=await cb(async(text,params=[]) => (await client.query(text,params)).rows);
  await client.query("commit");return result;
 }catch(e){await client.query("rollback").catch(()=>{});throw e;}finally{client.release();}
}
function mock(){
 const file=process.env.GIVER_LIVE_MOCK_PROVIDER_FILE;
 if(!file||!file.startsWith("/tmp/"))throw Error("Isolated mock file required.");
 async function read(){try{return JSON.parse(await readFile(file,"utf8"));}catch(e){if(e.code==="ENOENT")return {rooms:{}};throw e;}}
 async function save(state){const tmp=file+"."+id;await writeFile(tmp,JSON.stringify(state),{mode:0o600});await rename(tmp,file);}
 return{
  async openRoom(door){const s=await read();s.rooms[door.room]={capacity:door.viewerLimit+1,removed:[]};await save(s);return{room:door.room,maxParticipants:door.viewerLimit+1};},
  async closeRoom(room){const s=await read();if(s.failClose)throw Error("Mock closure ambiguous.");delete s.rooms[room];await save(s);return{closed:true};},
  opaqueIdentity(_room,_role,seat){return seat;},
  async removeSeat(room,identity){const s=await read();if(s.failRemove)throw Error("Mock seat removal ambiguous.");if(s.rooms[room])s.rooms[room].removed.push(identity);await save(s);return{removed:true};},
  issueJoin(){throw Error("Watchdog never issues client tokens.");},
 };
}
function real(){
 const url=process.env.GIVER_LIVEKIT_URL??"";
 if(url!=="wss://giver-live-test-x5tite92.livekit.cloud")throw Error("Pilot project mismatch.");
 return createLiveKitBuildControl({url,key:process.env.GIVER_LIVEKIT_KEY??"",secret:process.env.GIVER_LIVEKIT_SECRET??"",identityKey:process.env.GIVER_LIVEKIT_IDENTITY_SECRET??""},
  {plan:"Build",hardCapVerified:true,autoCreateDisabled:true,dedicatedMediaProject:true,noRecordingOrAgents:true},fetch);
}
const provider=mode==="mock"?mock():real();
try{
 while(!done){
   try{await watchdogTick(tx,provider,id);}catch{console.error("Watchdog tick not verified; admission will fail closed.");}
   await new Promise(resolve=>setTimeout(resolve,1000));
 }
}finally{await pool.end();}
