// Standalone control-plane prototype, NOT an HTTP service or deployed worker.
// One supervisor-owned writer. No app DB, account/session IDs, member data,
// stream content, credentials from environment or provider discovery.
import {mkdir,readFile,open,rename,unlink} from 'node:fs/promises';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
const HEARTBEAT_MS=8000,ROOM_MS=30*60_000,PROVIDER_TIMEOUT_MS=2500;
const id=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const finite=v=>Number.isSafeInteger(v)&&v>0;
function valid(record){return record===null||(record&&id(record.roomId)&&id(record.leaseId)&&finite(record.deadlineMs)&&finite(record.heartbeatUntilMs)&&typeof record.createdAck==='boolean'&&['armed','stopping','closed'].includes(record.state)&&(!record.closedMs||finite(record.closedMs)));}
function bounded(fn){let timer;return Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Provider timeout')),PROVIDER_TIMEOUT_MS)})]).finally(()=>clearTimeout(timer));}
export async function createLiveStopSentinel({directory,provider,clock=()=>Date.now()}){
 await mkdir(directory,{recursive:true,mode:0o700});const path=join(directory,'live-stop.json');
 let queue=Promise.resolve();const serial=fn=>{const result=queue.then(fn,fn);queue=result.catch(()=>{});return result;};
 async function read(){let record;try{record=JSON.parse(await readFile(path,'utf8'));}catch(e){if(e?.code==='ENOENT')return null;throw Error('Live sentinel state unreadable: refuse activation');}if(!valid(record))throw Error('Invalid live sentinel state: refuse activation');return record;}
 async function write(record){if(!valid(record))throw Error('Refusing invalid state');const file=join(directory,'.sentinel-'+randomUUID());const handle=await open(file,'wx',0o600);try{await handle.writeFile(JSON.stringify(record));await handle.sync();}finally{await handle.close();}try{await rename(file,path);const d=await open(directory,'r');try{await d.sync();}finally{await d.close();}}catch(e){await unlink(file).catch(()=>{});throw e;}}
 const current=()=>{const n=clock();if(!finite(n))throw Error('Invalid clock');return n;};
 const same=(r,input)=>Boolean(r&&id(input.roomId)&&id(input.leaseId)&&r.roomId===input.roomId&&r.leaseId===input.leaseId);
 const statusOf=r=>r?{roomId:r.roomId,state:r.state,deadlineMs:r.deadlineMs,createdAck:r.createdAck,heartbeatUntilMs:r.heartbeatUntilMs}:null;
 return {
  /** Arm durably before ANY create RPC. Same immutable ID/deadline only. */
  register(input){return serial(async()=>{const now=current();if(!id(input.roomId)||!id(input.leaseId)||!finite(input.deadlineMs)||input.deadlineMs<=now||input.deadlineMs>now+ROOM_MS||provider.isolation!=='verified-fixture')return null;const old=await read();if(old){return same(old,input)&&old.deadlineMs===input.deadlineMs&&old.state==='armed'&&old.heartbeatUntilMs>now?statusOf(old):null;}
   const record={roomId:input.roomId,leaseId:input.leaseId,deadlineMs:input.deadlineMs,heartbeatUntilMs:Math.min(input.deadlineMs,now+HEARTBEAT_MS),createdAck:false,state:'armed'};await write(record);return statusOf(record);});},
  heartbeat(input){return serial(async()=>{const now=current(),r=await read();if(!same(r,input)||r.state!=='armed')return null;if(r.deadlineMs<=now||r.heartbeatUntilMs<=now||provider.isolation!=='verified-fixture'){r.state='stopping';await write(r);return null;}r.heartbeatUntilMs=Math.min(r.deadlineMs,now+HEARTBEAT_MS);await write(r);return statusOf(r);});},
  /** A create request may arrive late. A confirmed ACK can resolve uncertainty,
   * not clear stop state. No token until canonical app and sentinel both agree. */
  confirmCreated(input){return serial(async()=>{const now=current(),r=await read();if(!same(r,input)||r.state==='closed')return null;r.createdAck=true;if(r.deadlineMs<=now||r.heartbeatUntilMs<=now)r.state='stopping';await write(r);return statusOf(r);});},
  requestStop(input){return serial(async()=>{const r=await read();if(!same(r,input)||r.state==='closed')return null;r.state='stopping';await write(r);return statusOf(r);});},
  status(input){return serial(async()=>{const r=await read();return same(r,input)?statusOf(r):null;});},
  /** Independently scheduled even if Giv'er app, DB, mobile client, or network
   * to Giv'er is down. Uses only the registered immutable exact provider room.
   * Provider outage/uncertain create => retain stop state and retry, never claim
   * disconnection from a timeout. The supervisor must keep trying until verified. */
  tick(){return serial(async()=>{const now=current(),r=await read();if(!r)return 'idle';if(r.state==='closed')return 'closed';if(r.state==='armed'&&r.deadlineMs>now&&r.heartbeatUntilMs>now&&provider.isolation==='verified-fixture')return 'armed';if(r.state!=='stopping'){r.state='stopping';await write(r);}
   try{await bounded(()=>provider.deleteRoom(r.roomId));}catch{}let absent=false;try{absent=await bounded(()=>provider.inspectRoom(r.roomId))===null;}catch{}
   if(absent&&r.createdAck&&provider.isolation==='verified-fixture'){r.state='closed';r.closedMs=current();await write(r);return 'closed';}return 'stopping';});},
  /** Explicit canonical acknowledgement after it has reconciled the same exact
   * closed room; no reset/identity recycling on a timeout. */
  acknowledgeClosed(input){return serial(async()=>{const r=await read();if(!same(r,input)||r.state!=='closed'||provider.isolation!=='verified-fixture')return false;let absent=false;try{absent=await bounded(()=>provider.inspectRoom(r.roomId))===null}catch{}if(!absent)return false;await write(null);return true;});},
 };
}
