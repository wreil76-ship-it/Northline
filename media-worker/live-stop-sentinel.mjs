// Independent control-plane prototype. No HTTP/service deployment, app DB,
// member/session/creator IDs, media, provider discovery, keys or token storage.
// SQLite is the control host's private, durable journal (not canonical PGlite).
import {mkdir,lstat,chmod,open} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const HEARTBEAT_MS=8000,ROOM_MS=30*60_000,PROVIDER_TIMEOUT_MS=2500;
const ACK_MS=5000,MAX_ROSTER=27,MAX_ATTEMPTS=64,CUTOFF_MARGIN_MS=10000;
const CLEANUP_LEASE_MS=15000,REVOCATION_FRESH_MS=30_000,ABSENCE_GAP_MS=15000,ABSENCE_SAMPLE_MAX_MS=5000;
const id=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const finite=v=>Number.isSafeInteger(v)&&v>0;
const exactRoom=i=>!!i&&id(i.roomId)&&id(i.leaseId)&&id(i.generationId)&&new Set([i.roomId,i.leaseId,i.generationId]).size===3&&finite(i.deadlineMs);
const exactIssue=i=>exactRoom(i)&&id(i.participantId)&&id(i.attemptId)&&new Set([i.roomId,i.leaseId,i.generationId,i.participantId,i.attemptId]).size===5;
const same=(r,input)=>!!r&&exactRoom(input)&&r.roomId===input.roomId&&r.leaseId===input.leaseId&&r.generationId===input.generationId&&r.deadlineMs===input.deadlineMs;
const roomFields=i=>({roomId:i.roomId,leaseId:i.leaseId,generationId:i.generationId,deadlineMs:i.deadlineMs});
const issueFields=i=>({...roomFields(i),participantId:i.participantId,attemptId:i.attemptId});
function valid(r){
 if(r===null)return true;
 if(!exactRoom(r)||!finite(r.lastClockMs)||!finite(r.heartbeatUntilMs)||r.heartbeatUntilMs>r.deadlineMs||typeof r.createdAck!=='boolean'||!['armed','stopping','closed'].includes(r.state)||!Array.isArray(r.roster)||r.roster.length>MAX_ROSTER)return false;
 if(r.state==='armed'?(r.stoppingAtMs!==null||r.closedMs!==null):(!finite(r.stoppingAtMs)||(r.state==='closed'?!finite(r.closedMs):r.closedMs!==null)))return false;
 for(const key of ['deleteAttemptedMs','deleteAckMs','absenceFirstMs','absenceLastMs','absenceConfirmedAtMs'])if(r[key]!==null&&!finite(r[key]))return false;
 if(r.deleteAckMs!==null&&(r.deleteAttemptedMs===null||r.deleteAckMs<r.deleteAttemptedMs))return false;
 if((r.absenceFirstMs===null)!==(r.absenceLastMs===null))return false;
 if(r.absenceFirstMs!==null&&(r.deleteAckMs===null||r.absenceFirstMs<r.deleteAckMs||r.absenceLastMs<r.absenceFirstMs||r.roster.some(p=>!p.revokeAck||r.absenceFirstMs<p.revokeAck.cutoffMs)))return false;
 if(r.absenceConfirmedAtMs!==null&&(r.absenceFirstMs===null||r.absenceConfirmedAtMs>r.absenceLastMs||r.absenceConfirmedAtMs-r.absenceFirstMs<ABSENCE_GAP_MS))return false;
 if(r.state==='closed'&&(r.absenceConfirmedAtMs===null||r.closedMs<r.absenceConfirmedAtMs||!r.createdAck||r.cleanupLeaseId!==null))return false;
 if(r.cleanupLeaseId===null?r.cleanupLeaseUntilMs!==null:!id(r.cleanupLeaseId)||!finite(r.cleanupLeaseUntilMs))return false;
 const identities=new Set(),attemptIds=new Set(),acks=new Set();
 for(const p of r.roster){
  if(!id(p.participantId)||[r.roomId,r.leaseId,r.generationId].includes(p.participantId)||identities.has(p.participantId)||!Array.isArray(p.attempts)||p.attempts.length<1||p.attempts.length>MAX_ATTEMPTS)return false;
  identities.add(p.participantId);
  if(p.revokeAck!==null&&(!finite(p.revokeAck.cutoffMs)||!finite(p.revokeAck.ackAtMs)||p.revokeAck.cutoffMs<=p.revokeAck.ackAtMs))return false;
  if(r.state==='closed'&&!p.revokeAck)return false;
  for(const a of p.attempts){
   if(!id(a.attemptId)||!id(a.ackId)||attemptIds.has(a.attemptId)||acks.has(a.ackId)||!finite(a.registeredMs)||!finite(a.ackExpiresMs)||a.ackExpiresMs<a.registeredMs||!['registered','consumed','signed','failed'].includes(a.state))return false;
   attemptIds.add(a.attemptId);acks.add(a.ackId);
  }
 }
 return true;
}
const digest=items=>createHash('sha256').update(items.slice().sort().join('\n')).digest('hex');
function statusOf(r){
 if(!r)return null;
 const revocations=r.roster.filter(p=>p.revokeAck).map(p=>({participantId:p.participantId,cutoffMs:p.revokeAck.cutoffMs,confirmedAtMs:p.revokeAck.ackAtMs}));
 const all=revocations.length===r.roster.length;
 return {...roomFields(r),state:r.state,retired:false,createdAck:r.createdAck,heartbeatUntilMs:r.heartbeatUntilMs,registeredIdentities:r.roster.length,issuedRosterDigest:digest(r.roster.map(p=>p.participantId)),revocationDigest:all?digest(revocations.map(p=>`${p.participantId}:${p.cutoffMs}:${p.confirmedAtMs}`)):null,allRevocationsAcknowledged:all,revocations,deleteAckMs:r.deleteAckMs,absenceFirstMs:r.absenceFirstMs,absenceLastMs:r.absenceLastMs,absenceConfirmedAtMs:r.absenceConfirmedAtMs,projectAbsenceVerified:r.state==='closed'};
}
const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
function validReceipt(r){return exactRoom(r)&&r.state==='closed'&&r.retired===true&&r.createdAck===true&&r.projectAbsenceVerified===true&&finite(r.absenceLastMs)&&r.absenceLastMs>=r.absenceConfirmedAtMs&&r.allRevocationsAcknowledged===true&&finite(r.retiredAtMs)&&finite(r.heartbeatUntilMs)&&Number.isSafeInteger(r.registeredIdentities)&&r.registeredIdentities>=0&&r.registeredIdentities<=MAX_ROSTER&&hash(r.issuedRosterDigest)&&hash(r.revocationDigest)&&Array.isArray(r.revocations)&&r.revocations.length===0&&finite(r.deleteAckMs)&&finite(r.absenceFirstMs)&&finite(r.absenceConfirmedAtMs)&&r.absenceFirstMs>=r.deleteAckMs&&r.absenceConfirmedAtMs-r.absenceFirstMs>=ABSENCE_GAP_MS&&r.retiredAtMs>=r.absenceLastMs;}

function bounded(fn){let timer;return Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Independent control timeout')),PROVIDER_TIMEOUT_MS)})]).finally(()=>clearTimeout(timer));}
function findAttempt(r,input){const participant=r.roster.find(p=>p.participantId===input.participantId);const attempt=participant?.attempts.find(a=>a.attemptId===input.attemptId);return {participant,attempt};}
function ackFor(input,attempt){return {...issueFields(input),ackId:attempt.ackId,ackExpiresMs:attempt.ackExpiresMs};}
// The official signer is trusted to sign cryptographically; this is an
// additional temporal/identity/room check, not signature authentication.
function tokenMatches(token,input,signStarted,now){
 if(typeof token!=='string'||token.length>5000||!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))return false;
 try{
  const payload=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
  const v=payload?.video,nbf=payload?.nbf,exp=payload?.exp;
  return payload?.sub===input.participantId&&v?.room==='giver-live-'+input.roomId&&v.roomJoin===true&&v.roomCreate!==true&&v.roomAdmin!==true&&v.roomRecord!==true&&v.canPublishData===false&&Number.isSafeInteger(nbf)&&Number.isSafeInteger(exp)&&nbf>=Math.floor(signStarted/1000)-1&&nbf<=Math.floor(now/1000)+1&&exp>Math.floor(now/1000)&&exp>nbf&&exp-nbf<=45&&exp*1000<=input.deadlineMs+999;
 }catch{return false;}
}
/** On a single control host SQLite serializes independent process writes.
 * The signer runs only in a bounded, fenced local write transaction AFTER
 * the pre-sign registration and single-use consume are both committed.
 * No HTTP signer endpoint, canonical keys or real provider use in this draft. */
export async function createLiveStopSentinel({directory,provider,clock=()=>Date.now()}){
 await mkdir(directory,{recursive:true,mode:0o700});
 const d=await lstat(directory);if(!d.isDirectory()||d.isSymbolicLink()||(d.mode&0o077)!==0)throw Error('Live sentinel directory must be private');
 // Prior JSON lacked roster/tombstones. Never silently migrate or free it.
 try{await lstat(join(directory,'live-stop.json'));throw Error('Legacy sentinel record has no issued roster; reviewed reconciliation required');}catch(e){if(e?.code!=='ENOENT')throw e;}
 const path=join(directory,'live-stop.sqlite'),marker=join(directory,'live-stop.initialized');
 const exists=async file=>{try{const s=await lstat(file);if(!s.isFile()||s.isSymbolicLink())throw Error('Invalid independent control journal path');return true;}catch(e){if(e?.code==='ENOENT')return false;throw e;}};
 const hasDb=await exists(path),hasMarker=await exists(marker);
 if(hasDb!==hasMarker)throw Error('Incomplete or lost independent control journal; reviewed reconciliation required');
 if(!hasMarker){
  // Persist marker first; a crash during fresh initialization deliberately
  // requires reconciliation, never silently initializes a lost journal.
  const f=await open(marker,'wx',0o600);try{await f.writeFile('giver-live-stop-v2\n');await f.sync();}finally{await f.close();}
  const dirHandle=await open(directory,'r');try{await dirHandle.sync();}finally{await dirHandle.close();}
 }
 const db=new DatabaseSync(path);try{
  await chmod(path,0o600);db.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
  if(!hasDb){db.exec(`CREATE TABLE local_state(id INTEGER PRIMARY KEY CHECK(id=1), record TEXT NOT NULL);
   CREATE TABLE retired_rooms(room_id TEXT PRIMARY KEY, receipt TEXT NOT NULL);
   INSERT INTO local_state(id,record) VALUES(1,'null');`);const dirHandle=await open(directory,'r');try{await dirHandle.sync();}finally{await dirHandle.close();}}
  // Existing journal must actually contain both schema and original singleton.
  // Never CREATE IF NOT EXISTS or INSERT a missing row in a prior database.
  const record=db.prepare('SELECT record FROM local_state WHERE id=1').get();
  if(!record||!valid(JSON.parse(record.record)))throw Error('Invalid independent stop journal');
  db.prepare('SELECT receipt FROM retired_rooms LIMIT 1').get();
 }catch(e){db.close();throw e;}
 let queue=Promise.resolve(),closed=false;
 const serial=fn=>{const result=queue.then(fn,fn);queue=result.catch(()=>{});return result;};
 const read=()=>{const row=db.prepare('SELECT record FROM local_state WHERE id=1').get();let r;try{r=JSON.parse(row?.record);}catch{throw Error('Unreadable independent stop state; refuse activation');}if(!valid(r))throw Error('Invalid independent stop state; refuse activation');return r;};
 const write=r=>{if(!valid(r))throw Error('Refusing invalid independent stop state');db.prepare('UPDATE local_state SET record=? WHERE id=1').run(JSON.stringify(r));};
 const retired=input=>{if(!exactRoom(input))return null;const row=db.prepare('SELECT receipt FROM retired_rooms WHERE room_id=?').get(input.roomId);if(!row)return null;let proof;try{proof=JSON.parse(row.receipt);}catch{throw Error('Unreadable retired stop receipt');}if(!validReceipt(proof))throw Error('Invalid retired stop receipt');return same(proof,input)?proof:null;};
 const dedicated=()=>provider.isolation==='verified-fixture'&&provider.dedicatedProject==='verified-fixture'&&typeof provider.inspectProjectEmpty==='function';
 const observe=async roomId=>{
  const [exact,project]=await Promise.allSettled([bounded(()=>provider.inspectRoom(roomId)),bounded(()=>provider.inspectProjectEmpty())]);
  return {exact:exact.status==='fulfilled'?(exact.value===null?'absent':exact.value&&typeof exact.value==='object'?'present':'unknown'):'unknown',projectEmpty:project.status==='fulfilled'&&project.value===true};
 };
 const current=()=>{const n=clock();if(!finite(n))throw Error('Invalid independent control clock');return n;};
 function fence(r,now){if(r.state==='closed')return;if(r.state!=='stopping'){r.state='stopping';r.stoppingAtMs=Math.max(r.lastClockMs,now);r.cleanupLeaseId=null;r.cleanupLeaseUntilMs=null;}}
 function refresh(r,now){
  // A backwards clock cannot extend a lease or allow a new sign. Provider
  // operations wait for a sane clock instead of issuing a stale cutoff.
  const sensible=now>=r.lastClockMs;
  if(r.state==='armed'&&(!sensible||r.deadlineMs<=now||r.heartbeatUntilMs<=now||!dedicated()))fence(r,now);
  r.lastClockMs=Math.max(r.lastClockMs,now);return sensible;
 }
 function armed(r,now,requireCreated=false){return !!r&&r.state==='armed'&&refresh(r,now)&&r.state==='armed'&&(!requireCreated||r.createdAck);}
 async function tx(fn,busyValue=null){
  if(closed)throw Error('Independent stop sentinel handle closed');
  try{db.exec('BEGIN IMMEDIATE');}catch(e){if(e?.code==='ERR_SQLITE_ERROR'&&e?.errcode===5)return busyValue;throw e;}
  try{const result=await fn();db.exec('COMMIT');return result;}catch(e){try{db.exec('ROLLBACK');}catch{}throw e;}
 }
 function lease(r,now,leaseId){return !!r&&r.state==='stopping'&&r.cleanupLeaseId===leaseId&&r.cleanupLeaseUntilMs>now&&now>=r.lastClockMs;}
 function release(r){r.cleanupLeaseId=null;r.cleanupLeaseUntilMs=null;}
 function resetAbsence(r){r.absenceFirstMs=null;r.absenceLastMs=null;r.absenceConfirmedAtMs=null;}
 function resetClosure(r){r.deleteAckMs=null;resetAbsence(r);for(const p of r.roster)p.revokeAck=null;}
 function demoteClosed(r,observed){r.state='stopping';r.closedMs=null;if(observed?.exact==='present')resetClosure(r);else resetAbsence(r);}
 function closedFresh(r,now){return dedicated()&&now>=r.lastClockMs&&now-r.absenceLastMs<=ABSENCE_SAMPLE_MAX_MS;}
 async function observeClosed(r){
  const before=current();
  if(!closedFresh(r,before)){demoteClosed(r);refresh(r,before);return false;}
  const observation=await observe(r.roomId),now=current();
  if(!closedFresh(r,now)||observation.exact!=='absent'||!observation.projectEmpty){demoteClosed(r,observation);refresh(r,now);return false;}
  r.absenceLastMs=now;refresh(r,now);return true;
 }
 return {
  /** Immutable arm before any provider create; retired room UUID can never be reused. */
  register(input){return serial(()=>tx(async()=>{
   const now=current();if(!exactRoom(input)||input.deadlineMs<=now||input.deadlineMs>now+ROOM_MS||!dedicated())return null;
   const old=read();if(old){const ok=same(old,input)&&armed(old,now);write(old);return ok?statusOf(old):null;}
   if(db.prepare("SELECT 1 FROM retired_rooms WHERE room_id=? OR json_extract(receipt,'$.closureInvalidated')=1").get(input.roomId))return null;
   const r={...roomFields(input),lastClockMs:now,heartbeatUntilMs:Math.min(input.deadlineMs,now+HEARTBEAT_MS),createdAck:false,state:'armed',stoppingAtMs:null,closedMs:null,cleanupLeaseId:null,cleanupLeaseUntilMs:null,deleteAttemptedMs:null,deleteAckMs:null,absenceFirstMs:null,absenceLastMs:null,absenceConfirmedAtMs:null,roster:[]};write(r);return statusOf(r);
  }));},
  heartbeat(input){return serial(()=>tx(async()=>{const now=current(),r=read();if(!same(r,input))return null;const ok=armed(r,now);if(ok)r.heartbeatUntilMs=Math.min(r.deadlineMs,now+HEARTBEAT_MS);write(r);return ok?statusOf(r):null;}));},
  confirmCreated(input){return serial(()=>tx(async()=>{const now=current(),r=read();if(!same(r,input)||r.state==='closed')return null;refresh(r,now);r.createdAck=true;write(r);return statusOf(r);}));},
  requestStop(input){return serial(()=>tx(async()=>{const now=current(),r=read();if(!same(r,input)||r.state==='closed')return null;refresh(r,now);fence(r,now);write(r);return statusOf(r);}));},
  status(input){return serial(()=>tx(async()=>{const r=read();if(!same(r,input)){const proof=retired(input);return proof?.closureInvalidated?{...proof,projectAbsenceVerified:false}:proof;}const now=current();if(r.state==='closed'&&!closedFresh(r,now))demoteClosed(r);refresh(r,now);write(r);return statusOf(r);}));},
  /** Commit opaque issued/pre-sign roster before a signer can run. Same
   * attempt may recover its original unused ACK, never a consumed one. */
  registerIssued(input){return serial(()=>tx(async()=>{
   const now=current(),r=read();if(!exactIssue(input)||!same(r,input))return null;
   if(!armed(r,now,true)){write(r);return null;}
   const found=findAttempt(r,input);
   if(found.attempt){write(r);return found.attempt.state==='registered'&&found.attempt.ackExpiresMs>now?ackFor(input,found.attempt):null;}
   if(r.roster.some(p=>p.attempts.some(a=>a.attemptId===input.attemptId))||(!found.participant&&r.roster.length>=MAX_ROSTER)||(found.participant&&found.participant.attempts.length>=MAX_ATTEMPTS)){write(r);return null;}
   const participant=found.participant??{participantId:input.participantId,attempts:[],revokeAck:null};
   if(!found.participant)r.roster.push(participant);
   const attempt={attemptId:input.attemptId,ackId:randomUUID(),registeredMs:now,ackExpiresMs:Math.min(now+ACK_MS,r.heartbeatUntilMs,r.deadlineMs),state:'registered'};
   participant.attempts.push(attempt);write(r);return ackFor(input,attempt);
  }));},
  /** One-time ACK consume commits before the independent trusted local signer.
   * A second local transaction fences concurrent stop/writers throughout the
   * bounded sign. It never publishes a JWT until a fresh-state commit succeeds.
   * No token is persisted. Timeout/clock change discards even late signer output. */
  signRegistered(input,signer){return serial(async()=>{
   if(!exactIssue(input)||!id(input.ackId)||typeof signer!=='function')return null;
   const consumed=await tx(async()=>{
    const now=current(),r=read();if(!same(r,input))return false;
    const {attempt}=findAttempt(r,input);const ok=armed(r,now,true)&&attempt?.ackId===input.ackId&&attempt.state==='registered'&&attempt.ackExpiresMs>now;
    if(ok)attempt.state='consumed';write(r);return !!ok;
   },false);
   if(!consumed)return null;
   // Stop may have won the short gap since the consume commit; then no signer.
   return tx(async()=>{
    const started=current(),r=read();if(!same(r,input))return null;
    const {attempt}=findAttempt(r,input);
    if(!armed(r,started,true)||attempt?.ackId!==input.ackId||attempt.state!=='consumed'||attempt.ackExpiresMs<=started){if(attempt?.ackId===input.ackId&&attempt.state==='consumed')attempt.state='failed';write(r);return null;}
    let token=null;try{token=await bounded(signer);}catch{}
    let ended;try{ended=current();}catch{ended=r.lastClockMs;fence(r,ended);}
    const ok=armed(r,ended,true)&&attempt.ackExpiresMs>ended&&tokenMatches(token,input,started,ended);
    attempt.state=ok?'signed':'failed';
    // Sign failure/expiry cannot publish. Unknown signing completion is
    // conservative: fence room, revoke the already committed identity.
    if(!ok)fence(r,ended);
    write(r);return ok?token:null;
   });
  });},
  /** Independently scheduled through canonical app/DB outage. Separate durable
   * cleanup lease fences stale worker completions; exact room never reused. */
  tick(){return serial(async()=>{
   const job=await tx(async()=>{
    const now=current(),r=read();if(!r)return 'idle';if(r.state==='closed'){const stable=await observeClosed(r);write(r);return stable?'closed':'stopping';}
    const sensible=refresh(r,now);
    if(r.state==='armed'){write(r);return 'armed';}
    if(!sensible||!dedicated()){resetAbsence(r);write(r);return 'stopping';}
    if(r.cleanupLeaseUntilMs>now){write(r);return 'stopping';}
    if(r.absenceLastMs!==null&&now-r.absenceLastMs>ABSENCE_SAMPLE_MAX_MS)resetAbsence(r);
    const leaseId=randomUUID();r.cleanupLeaseId=leaseId;r.cleanupLeaseUntilMs=now+CLEANUP_LEASE_MS;write(r);
    // All identities ever registered, even incomplete sign/voluntarily departed.
    return {...roomFields(r),cleanupLeaseId:leaseId,previousDeleteAckMs:r.deleteAckMs,previousDeleteAttemptedMs:r.deleteAttemptedMs,identities:r.deleteAckMs!==null?[]:r.roster.filter(p=>!p.revokeAck||p.revokeAck.ackAtMs<=now-REVOCATION_FRESH_MS).map(p=>p.participantId)};
   },'busy');
   if(typeof job==='string')return job;
   // A failed/uncertain prior DeleteRoom may have succeeded. Never blindly
   // re-delete an absent room, nor touch an unrelated room in this project.
   if(job.previousDeleteAckMs===null&&job.previousDeleteAttemptedMs!==null){
    const observation=await observe(job.roomId);
    if(observation.exact!=='present'){
     return tx(async()=>{const now=current(),r=read();if(same(r,job)&&lease(r,now,job.cleanupLeaseId)){refresh(r,now);resetAbsence(r);release(r);write(r);}return 'stopping';},'stopping');
    }
   }
   const at=current();
   const cutoff=new Date(Math.floor(at/1000)*1000+CUTOFF_MARGIN_MS);
   const revoked=await Promise.all(job.identities.map(async participantId=>{
    try{await bounded(()=>provider.revokeParticipant(job.roomId,participantId,cutoff));return {participantId,cutoffMs:cutoff.getTime(),ackAtMs:current()};}catch{return null;}
   }));
   const canDelete=await tx(async()=>{
    const now=current(),r=read();if(!same(r,job)||!lease(r,now,job.cleanupLeaseId))return false;
    refresh(r,now);
    for(const ack of revoked){if(!ack)continue;const p=r.roster.find(p=>p.participantId===ack.participantId);if(p&&ack.ackAtMs<=now&&ack.ackAtMs>=at&&ack.ackAtMs<ack.cutoffMs-1000)p.revokeAck={cutoffMs:ack.cutoffMs,ackAtMs:ack.ackAtMs};}
    const all=r.roster.every(p=>p.revokeAck&&(r.deleteAckMs!==null||p.revokeAck.ackAtMs>now-REVOCATION_FRESH_MS));
    if(!all)release(r);
    else if(r.deleteAckMs===null)r.deleteAttemptedMs=now;write(r);return all;
   },false);
   // No normal delete until every issued identity has a recent exact provider
   // acknowledgement. ListRooms absence cannot substitute for a revoke ACK.
   if(!canDelete)return 'stopping';
   // An explicit successful delete acknowledgement is durable before either
   // absence observation. Subsequent polls inspect instead of treating a
   // second DeleteRoom NotFound as an acknowledgement.
   if(job.previousDeleteAckMs===null){
    let deleted=false;try{await bounded(()=>provider.deleteRoom(job.roomId));deleted=true;}catch{}
    const saved=await tx(async()=>{
     const now=current(),r=read();if(!same(r,job)||!lease(r,now,job.cleanupLeaseId))return false;
     refresh(r,now);
     if(deleted)r.deleteAckMs=now;else release(r);
     write(r);return deleted;
    },false);
    if(!saved)return 'stopping';
   }
   const observed=await observe(job.roomId);
   return tx(async()=>{
    const now=current(),r=read();if(!same(r,job)||!lease(r,now,job.cleanupLeaseId))return 'stopping';
    const sensible=refresh(r,now);release(r);
    const all=r.roster.every(p=>p.revokeAck&&r.deleteAckMs!==null&&p.revokeAck.ackAtMs<=r.deleteAckMs&&p.revokeAck.ackAtMs>r.deleteAckMs-REVOCATION_FRESH_MS);
    const pastCutoffs=r.roster.every(p=>p.revokeAck&&now>=p.revokeAck.cutoffMs);
    if(observed.exact==='present')resetClosure(r);
    else if(!sensible||!dedicated()||!all||!pastCutoffs||observed.exact!=='absent'||!observed.projectEmpty||r.deleteAckMs===null)resetAbsence(r);
    else {
     if(r.absenceLastMs===null||now-r.absenceLastMs>ABSENCE_SAMPLE_MAX_MS)resetAbsence(r);
     if(r.absenceFirstMs===null)r.absenceFirstMs=now;
     r.absenceLastMs=now;
     if(now-r.absenceFirstMs>=ABSENCE_GAP_MS)r.absenceConfirmedAtMs=now;
    }
    // Sample exact absence and zero project rooms for at least 15 seconds
    // after the cutoff and explicit delete ACK; any nonzero/unknown or
    // sampling outage resets stability. This is not a future guarantee.
    if(all&&r.absenceConfirmedAtMs!==null&&r.createdAck&&dedicated()){
     r.state='closed';r.closedMs=now;write(r);return 'closed';
    }
    write(r);return 'stopping';
   },'stopping');
  });},
  /** Canonical acknowledgement only after independently re-observing confirmed
   * absence. The opaque retired room UUID remains permanently non-reusable. */
  acknowledgeClosed(input){return serial(()=>tx(async()=>{
   // Hold the private journal lock across a bounded final observation so
   // concurrent closed sampling cannot publish a superseded closure.
   const historical=retired(input);
   if(historical){
    // A lost ACK can be retried only against this exact retired room while
    // there is no newly armed room. Re-observe both scopes; a revived retired
    // room has scrubbed roster, so block further arm for reviewed recovery.
    if(read()||historical.closureInvalidated||!dedicated())return false;
    const observation=await observe(input.roomId);
    if(observation.exact==='present'){
     db.prepare('UPDATE retired_rooms SET receipt=? WHERE room_id=?').run(JSON.stringify({...historical,closureInvalidated:true}),input.roomId);
     return false;
    }
    return observation.exact==='absent'&&observation.projectEmpty&&dedicated();
   }
   const r=read();if(!same(r,input)||r.state!=='closed')return false;
   if(!await observeClosed(r)){write(r);return false;}
   const now=current();
   // Exact historical proof and opaque roster commitments; no identity/attempt
   // history after canonical acknowledgement.
   const receipt={...statusOf(r),retired:true,retiredAtMs:now,revocations:[]};
   if(!validReceipt(receipt))throw Error('Invalid retired stop receipt');
   db.prepare('INSERT INTO retired_rooms(room_id,receipt) VALUES(?,?)').run(r.roomId,JSON.stringify(receipt));write(null);return true;
  },false));},
  close(){return serial(async()=>{if(!closed){closed=true;db.close();}});},
 };
}
