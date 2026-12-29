// Local SQLite/control-host only. Synthetic opaque room IDs and JWT-shaped
// fixtures; no cloud/provider network, actual key, member/session data or media.
import assert from 'node:assert/strict';
import {mkdtemp,rm,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {createLiveStopSentinel} from '../media-worker/live-stop-sentinel.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const jwt=(room,participant,now,validity=45)=>`fixture.${Buffer.from(JSON.stringify({sub:participant,nbf:Math.floor(now/1000),exp:Math.floor(now/1000)+validity,video:{room:'giver-live-'+room,roomJoin:true,roomCreate:false,roomAdmin:false,roomRecord:false,canPublishData:false}})).toString('base64url')}.synthetic`;
if(process.argv[2]==='--crash-child'){
 const payload=await new Promise(resolve=>process.once('message',resolve));
 const sentinel=await createLiveStopSentinel({directory:payload.directory,provider:{isolation:'verified-fixture',dedicatedProject:'verified-fixture',inspectProjectEmpty:async()=>true},clock:()=>payload.now});
 await sentinel.signRegistered(payload.ack,()=>{process.send('signer-entered');return new Promise(()=>{});});
 // The parent intentionally kills this synthetic child while its signer holds
 // the local SQLite write lock. Never publish a token or run provider I/O.
 process.send('unexpected-return'); process.exit(1);
}
const base=await mkdtemp(join(tmpdir(),'giver-stop-sentinel-'));
let now=Date.now();const handles=[];
const room=()=>({roomId:randomUUID(),leaseId:randomUUID(),generationId:randomUUID(),deadlineMs:now+1_800_000});
const issue=(r,participantId=randomUUID())=>({...r,participantId,attemptId:randomUUID()});
class FixtureProvider {
 isolation='verified-fixture'; dedicatedProject='verified-fixture'; rooms=new Set(); propagation=new Map(); revoked=new Map(); calls=[]; failRevokeId=null; failDelete=false; failInspect=false; failProject=false; projectNonzero=false; hangProject=false; delayIdentity=null; releaseRevoke=null;
 key(r,p){return r+':'+p;}
 async revokeParticipant(r,p,cutoff){
  this.calls.push(['revoke',r,p,cutoff.getTime()]);assert.ok(cutoff.getTime()>=now+9000&&cutoff.getTime()<=now+60_000,'fresh explicit cutoff');
  if(this.failRevokeId===p)throw Error('Synthetic uncertain revoke');
  if(this.delayIdentity===p){this.delayIdentity=null;await new Promise(resolve=>{this.releaseRevoke=resolve;});}
  this.revoked.set(this.key(r,p),Math.max(this.revoked.get(this.key(r,p))??0,cutoff.getTime()));
 }
 async deleteRoom(r){this.calls.push(['delete',r]);if(this.failDelete)throw Error('Synthetic unknown delete');this.rooms.delete(r);this.propagation.set(r,now+10000);}
 async inspectRoom(r){this.calls.push(['inspect',r]);if(this.failInspect)throw Error('Synthetic inspect outage');return this.rooms.has(r)?{}:null;}
 async inspectProjectEmpty(){this.calls.push(['project']);if(this.failProject)throw Error('Synthetic project outage');if(this.hangProject)return new Promise(()=>{});return !this.projectNonzero&&this.rooms.size===0;}
 /** Model observed propagation: deletion/absence can still permit stale token
  * join in existing routing window unless explicit identity revocation applied. */
 join(token){const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));const roomId=claims.video.room.slice('giver-live-'.length);const cutoff=this.revoked.get(this.key(roomId,claims.sub))??0;
  if(claims.nbf*1000<=cutoff||claims.exp*1000<=now||(!this.rooms.has(roomId)&&(this.propagation.get(roomId)??0)<=now))return false;this.rooms.add(roomId);return true;
 }
}
const provider=new FixtureProvider();
const newDir=async name=>{const d=join(base,name);return d;};
const make=async (directory,p=provider)=>{const s=await createLiveStopSentinel({directory,provider:p,clock:()=>now});handles.push(s);return s;};
const sign=async(s,i)=>{const a=await s.registerIssued(i);assert.ok(a);return s.signRegistered(a,async()=>jwt(i.roomId,i.participantId,now));};
const stableAfter=async(s,r)=>{
 let proof=await s.status(r);
 now=Math.max(now,...proof.revocations.map(p=>p.cutoffMs));
 assert.equal(await s.tick(),'stopping');
 proof=await s.status(r);assert.ok(proof.absenceFirstMs!==null);
 now+=5000;assert.equal(await s.tick(),'stopping');
 now+=5000;assert.equal(await s.tick(),'stopping');
 now+=4999;assert.equal(await s.tick(),'stopping');
 now++;assert.equal(await s.tick(),'closed');
 proof=await s.status(r);assert.ok(proof.absenceConfirmedAtMs-proof.absenceFirstMs>=15000);assert.equal(proof.projectAbsenceVerified,true);assert.ok(proof.absenceLastMs>=proof.absenceConfirmedAtMs);return proof;
};
const closeAfter=async(s,r)=>{assert.equal(await s.tick(),'stopping');const first=await s.status(r);assert.equal(first.state,'stopping');assert.ok(first.deleteAckMs!==null);const proof=await stableAfter(s,r);assert.ok(await s.acknowledgeClosed(r));return proof;};
try{
 // Regression: deleting alone with exact absent observation DOES NOT revoke
 // stale host token during routing propagation in this synthetic model.
 const unsafe=room(),before=jwt(unsafe.roomId,randomUUID(),now);provider.rooms.add(unsafe.roomId);await provider.deleteRoom(unsafe.roomId);assert.equal(await provider.inspectRoom(unsafe.roomId),null);assert.equal(provider.join(before),true,'Delete+absence permits stale host rejoin during propagation');provider.rooms.delete(unsafe.roomId);provider.calls=[];
 const directory=await newDir('primary');let s=await make(directory),r=room(),wrong={...r,generationId:randomUUID()};
 assert.equal((await s.register(r)).state,'armed');assert.equal(await s.register(wrong),null);assert.equal(await s.heartbeat(wrong),null);assert.equal(await s.registerIssued(issue(r)),null,'no roster before confirmed create');
 provider.rooms.add(r.roomId);assert.equal((await s.confirmCreated(r)).createdAck,true);
 const h=issue(r),g=issue(r),v=issue(r),pending=issue(r),failed=issue(r);
 const hAck=await s.registerIssued(h);assert.ok(hAck);assert.deepEqual(await s.registerIssued(h),hAck,'idempotent unused registration');assert.equal(await s.registerIssued({...h,participantId:randomUUID()}),null,'attempt cannot change participant');
 let signerCalls=0;const hostToken=await s.signRegistered(hAck,async()=>{signerCalls++;const inspection=new DatabaseSync(join(directory,'live-stop.sqlite'),{readOnly:true});const persisted=JSON.parse(inspection.prepare('select record from local_state').get().record);inspection.close();assert.equal(persisted.roster.find(p=>p.participantId===h.participantId).attempts[0].state,'consumed','consume committed before independent signer');return jwt(r.roomId,h.participantId,now)});assert.ok(hostToken);assert.equal(await s.signRegistered(hAck,async()=>{signerCalls++;return hostToken}),null);assert.equal(signerCalls,1);assert.equal(await s.registerIssued(h),null);
 assert.equal(await s.signRegistered({...hAck,ackId:randomUUID()},async()=>{signerCalls++;return hostToken}),null);assert.equal(signerCalls,1);
 const guestToken=await sign(s,g),viewerToken=await sign(s,v);assert.ok(guestToken&&viewerToken);assert.ok(provider.join(hostToken)&&provider.join(guestToken)&&provider.join(viewerToken));
 // Voluntary guest departure doesn't erase issued identity; viewer receives
 // a newer provider refresh. Both must be explicitly revoked at stop.
 now+=1000;const refreshedViewer=jwt(r.roomId,v.participantId,now);const pAck=await s.registerIssued(pending);assert.ok(pAck);
 assert.equal((await s.status(r)).registeredIdentities,4);const rosterRead=new DatabaseSync(join(directory,'live-stop.sqlite'),{readOnly:true});const persistedText=rosterRead.prepare('select record from local_state').get().record;rosterRead.close();for(const token of [hostToken,guestToken,viewerToken,refreshedViewer])assert.ok(!persistedText.includes(token),'no token persisted');
 const failedAck=await s.registerIssued(failed);assert.ok(failedAck);
 assert.equal(await s.signRegistered(failedAck,async()=>{throw Error('Synthetic signer failed')}),null);assert.equal((await s.status(r)).state,'stopping');
 assert.equal(await s.registerIssued(issue(r)),null);assert.equal(await s.signRegistered(pAck,async()=>{signerCalls++;return hostToken}),null);assert.equal(signerCalls,1);
 // Failed exact revoke retains durable STOPPING; absolutely no normal delete.
 provider.failRevokeId=g.participantId;assert.equal(await s.tick(),'stopping');let proof=await s.status(r);assert.equal(proof.revocations.length,4);assert.equal(proof.deleteAckMs,null);assert.equal(provider.calls.filter(c=>c[0]==='delete'&&c[1]===r.roomId).length,0);
 assert.equal(await s.acknowledgeClosed(r),false);assert.equal(await s.heartbeat(r),null);await s.close();
 // Restart with durable partial revocation evidence and no canonical app DB.
 s=await make(directory);assert.equal((await s.status(r)).state,'stopping');assert.equal((await s.status(r)).registeredIdentities,5);provider.failRevokeId=null;
 assert.equal(await s.tick(),'stopping');proof=await s.status(r);assert.equal(proof.revocations.length,5);assert.ok(proof.deleteAckMs!==null&&proof.absenceFirstMs===null);assert.equal(provider.join(hostToken),false);assert.equal(provider.join(viewerToken),false);assert.equal(provider.join(refreshedViewer),false);assert.equal(provider.join(guestToken),false);
 const actions=provider.calls.filter(c=>c[1]===r.roomId);const deleteAt=actions.findIndex(c=>c[0]==='delete');for(const p of [h,g,v,pending,failed])assert.ok(actions.slice(0,deleteAt).some(c=>c[0]==='revoke'&&c[2]===p.participantId),'every registered identity revoked before delete');
 proof=await stableAfter(s,r);assert.equal(await s.register(room()),null,'no next room before canonical closure ack');assert.equal(await s.acknowledgeClosed(r),true);const receipt=await s.status(r);assert.equal(receipt.retired,true);assert.deepEqual(receipt.revocations,[]);assert.equal(receipt.registeredIdentities,5);assert.equal(receipt.issuedRosterDigest,createHash('sha256').update([h,g,v,pending,failed].map(p=>p.participantId).sort().join('\n')).digest('hex'));assert.equal(receipt.revocationDigest,proof.revocationDigest);assert.equal(await s.acknowledgeClosed(wrong),false);assert.equal(await s.status(wrong),null);await s.close();s=await make(directory);assert.deepEqual(await s.status(r),receipt,'retired exact receipt persists across canonical/sentinel process restart');assert.equal(await s.register({...room(),roomId:r.roomId}),null,'retired room never reused');assert.equal(await s.registerIssued(h),null);assert.equal(await s.signRegistered(hAck,async()=>{signerCalls++;return hostToken}),null);assert.equal(signerCalls,1);
 // Exact member-free state is retired; no tokens, key, role or identity history.
 const journal=new DatabaseSync(join(directory,'live-stop.sqlite'),{readOnly:true});assert.equal(journal.prepare('select record from local_state').get().record,'null');const retiredRow=journal.prepare('select room_id,receipt from retired_rooms').get();assert.equal(retiredRow.room_id,r.roomId);for(const p of [h,g,v,pending,failed])assert.ok(!retiredRow.receipt.includes(p.participantId),'retired receipt scrubs identity details');journal.close();
 // Retry of canonical ACK after new room arm reads old receipt only, never
 // touches the new room or makes a provider call for the old generation.
 const next=room();assert.ok(await s.register(next));const callsBeforeRetry=provider.calls.length;assert.equal(await s.acknowledgeClosed(r),false);assert.deepEqual(await s.status(r),receipt);assert.equal((await s.status(next)).state,'armed');assert.equal(provider.calls.length,callsBeforeRetry);await s.confirmCreated(next);await s.requestStop(next);await closeAfter(s,next);
 // Two separate local handles: a second process cannot fence/issue while
 // trusted signing holds the local DB write lock. If the lease/deadline
 // expires during that sign, even a valid-looking late token is discarded.
 const delayedPath=await newDir('delayed-sign');const a=await make(delayedPath),b=await make(delayedPath),lateRoom=room();await a.register(lateRoom);provider.rooms.add(lateRoom.roomId);await a.confirmCreated(lateRoom);
 const late=issue(lateRoom),ack=await a.registerIssued(late);let releaseSign,entered=false;const inFlight=a.signRegistered(ack,()=>{entered=true;return new Promise(resolve=>{releaseSign=resolve;});});while(!entered)await pause(1);
 assert.equal(await b.tick(),'busy');assert.equal(await b.registerIssued(issue(lateRoom)),null);now+=9000;releaseSign(jwt(lateRoom.roomId,late.participantId,now));assert.equal(await inFlight,null);assert.equal((await b.status(lateRoom)).state,'stopping');assert.equal(await b.signRegistered(ack,async()=>{throw Error('must not sign')}),null);await closeAfter(b,lateRoom);
 // True OS process crash during sign, not merely an in-process mock restart.
 const crashPath=await newDir('crash-child'),crash=await make(crashPath),crashRoom=room();await crash.register(crashRoom);provider.rooms.add(crashRoom.roomId);await crash.confirmCreated(crashRoom);const crashInput=issue(crashRoom),crashAck=await crash.registerIssued(crashInput);
 const child=fork(fileURLToPath(import.meta.url),['--crash-child'],{stdio:['ignore','ignore','ignore','ipc']});const childExit=once(child,'exit');child.send({directory:crashPath,now,ack:crashAck});const [msg]=await Promise.race([once(child,'message'),pause(5000).then(()=>{throw Error('Synthetic child did not start signing');})]);assert.equal(msg,'signer-entered');child.kill('SIGKILL');await childExit;
 assert.equal(await crash.signRegistered(crashAck,async()=>{throw Error('Consumed attempt must not sign twice')}),null);now+=9000;assert.equal(await crash.registerIssued(issue(crashRoom)),null);const crashProof=await closeAfter(crash,crashRoom);assert.equal(crashProof.revocations[0].participantId,crashInput.participantId);
 // Delayed create arriving after first absence invalidates proof and redoes
 // exact cleanup. Unknown create ACK cannot release capacity.
 const delayed=await make(await newDir('delayed-create')),dRoom=room();await delayed.register(dRoom);now+=9000;assert.equal(await delayed.tick(),'stopping');provider.rooms.add(dRoom.roomId);now+=2000;assert.equal(await delayed.tick(),'stopping');assert.equal((await delayed.status(dRoom)).deleteAckMs,null);assert.equal(await delayed.acknowledgeClosed(dRoom),false);assert.equal((await delayed.confirmCreated(dRoom)).state,'stopping');await closeAfter(delayed,dRoom);
 // Expired ACK remains stale even if canonical heartbeat renews; never signs
 // with a late/replayed registration. A new explicit attempt is permitted.
 const expiry=await make(await newDir('ack-expiry')),eRoom=room();await expiry.register(eRoom);await expiry.confirmCreated(eRoom);const eInput=issue(eRoom),eAck=await expiry.registerIssued(eInput);now+=5001;assert.ok(await expiry.heartbeat(eRoom));assert.equal(await expiry.signRegistered(eAck,async()=>{throw Error('stale ack must not sign')}),null);assert.equal(await expiry.registerIssued(eInput),null);assert.ok(await sign(expiry,issue(eRoom,eInput.participantId)));await expiry.requestStop(eRoom);await closeAfter(expiry,eRoom);
 // Failed delete ACK cannot be replaced by an absent observation. A failed
 // observation resets the gap; new exact observations are required.
 const unknown=await make(await newDir('unknown-delete')),uRoom=room();await unknown.register(uRoom);provider.rooms.add(uRoom.roomId);await unknown.confirmCreated(uRoom);await unknown.requestStop(uRoom);provider.failDelete=true;assert.equal(await unknown.tick(),'stopping');assert.equal((await unknown.status(uRoom)).deleteAckMs,null);provider.failDelete=false;assert.equal(await unknown.tick(),'stopping');now+=2000;provider.failInspect=true;assert.equal(await unknown.tick(),'stopping');assert.equal((await unknown.status(uRoom)).absenceFirstMs,null);provider.failInspect=false;assert.equal(await unknown.tick(),'stopping');await stableAfter(unknown,uRoom);provider.rooms.add(uRoom.roomId);assert.equal(await unknown.acknowledgeClosed(uRoom),false);assert.equal((await unknown.status(uRoom)).state,'stopping');await closeAfter(unknown,uRoom);
 // Stale cleanup worker's late ACK cannot advance/overwrite new lease.
 const leasePath=await newDir('cleanup-fence'),l1=await make(leasePath),l2=await make(leasePath),lRoom=room();await l1.register(lRoom);provider.rooms.add(lRoom.roomId);await l1.confirmCreated(lRoom);const lInput=issue(lRoom);assert.ok(await sign(l1,lInput));await l1.requestStop(lRoom);provider.delayIdentity=lInput.participantId;const stale=l1.tick();while(!provider.releaseRevoke)await pause(1);now+=16000;assert.equal(await l2.tick(),'stopping');const newer=await l2.status(lRoom);provider.releaseRevoke();assert.equal(await stale,'stopping');assert.equal((await l2.status(lRoom)).revocations[0].cutoffMs,newer.revocations[0].cutoffMs);await stableAfter(l2,lRoom);assert.ok(await l2.acknowledgeClosed(lRoom));provider.releaseRevoke=null;
 // Fixed absolute deadline beats heartbeat; cap is 27 identities for entire
 // lifetime, no admission recycling. Backward clock immediately fences room.
 const cap=await make(await newDir('capacity')),cRoom={...room(),deadlineMs:now+3000};await cap.register(cRoom);await cap.confirmCreated(cRoom);for(let i=0;i<27;i++)assert.ok(await cap.registerIssued(issue(cRoom)));assert.equal(await cap.registerIssued(issue(cRoom)),null);now+=2000;assert.ok(await cap.heartbeat(cRoom));now+=1001;assert.equal(await cap.tick(),'stopping');await stableAfter(cap,cRoom);assert.ok(await cap.acknowledgeClosed(cRoom));
 const backwards=await make(await newDir('backward-clock')),bRoom=room();await backwards.register(bRoom);await backwards.confirmCreated(bRoom);now-=1000;assert.equal(await backwards.heartbeat(bRoom),null);assert.equal(await backwards.registerIssued(issue(bRoom)),null);assert.equal(await backwards.tick(),'stopping');now+=1000;await closeAfter(backwards,bRoom);
 // Project-wide samples catch observed transient nonzero at +230ms even
 // when exact room looks absent. Never revoke/delete an unrelated room.
 const stabilityDir=await newDir('stable-project'),stable=await make(stabilityDir),sRoom=room();await stable.register(sRoom);provider.rooms.add(sRoom.roomId);await stable.confirmCreated(sRoom);await stable.requestStop(sRoom);assert.equal(await stable.tick(),'stopping');
 const unrelated=room().roomId,ownDeletes=()=>provider.calls.filter(c=>c[0]==='delete'&&c[1]===sRoom.roomId).length;
 const deleteCount=ownDeletes();now+=230;provider.rooms.add(unrelated);assert.equal(await stable.tick(),'stopping');assert.equal((await stable.status(sRoom)).absenceFirstMs,null);
 provider.rooms.delete(unrelated);assert.equal(await stable.tick(),'stopping');now+=5000;assert.equal(await stable.tick(),'stopping');provider.failProject=true;now+=1000;assert.equal(await stable.tick(),'stopping');assert.equal((await stable.status(sRoom)).absenceFirstMs,null);provider.failProject=false;
 assert.equal(await stable.tick(),'stopping');provider.hangProject=true;const boundedAt=Date.now();assert.equal(await stable.tick(),'stopping');assert.ok(Date.now()-boundedAt<4500,'project observation is bounded');assert.equal((await stable.status(sRoom)).absenceFirstMs,null);provider.hangProject=false;
 assert.equal(await stable.tick(),'stopping');now+=4000;assert.equal(await stable.tick(),'stopping');await stable.close();const restarted=await make(stabilityDir);now+=5001;assert.equal(await restarted.tick(),'stopping');assert.equal((await restarted.status(sRoom)).absenceFirstMs,now);
 await stableAfter(restarted,sRoom);now+=1000;assert.equal(await restarted.tick(),'closed');provider.rooms.add(unrelated);assert.equal(await restarted.acknowledgeClosed(sRoom),false);assert.equal((await restarted.status(sRoom)).state,'stopping');assert.equal(ownDeletes(),deleteCount);assert.ok(!provider.calls.some(c=>c[0]==='delete'&&c[1]===unrelated));provider.rooms.delete(unrelated);
 await stableAfter(restarted,sRoom);
 // Exact own revival demotes proof, then re-revokes and deletes only own.
 provider.rooms.add(sRoom.roomId);assert.equal(await restarted.tick(),'stopping');assert.equal((await restarted.status(sRoom)).deleteAckMs,null);await closeAfter(restarted,sRoom);assert.equal(ownDeletes(),deleteCount+1);
 // Retired ACK retry re-observes both scopes; exact revival cannot be
 // safely cleaned after roster scrubbing and durably blocks all new arm.
 assert.ok(await restarted.acknowledgeClosed(sRoom));provider.projectNonzero=true;assert.equal(await restarted.acknowledgeClosed(sRoom),false);provider.projectNonzero=false;assert.ok(await restarted.acknowledgeClosed(sRoom));
 provider.rooms.add(sRoom.roomId);assert.equal(await restarted.acknowledgeClosed(sRoom),false);assert.equal((await restarted.status(sRoom)).projectAbsenceVerified,false);provider.rooms.delete(sRoom.roomId);assert.equal(await restarted.acknowledgeClosed(sRoom),false);assert.equal(await restarted.register(room()),null);
 // Unknown deletion with actual absence cannot be retried blindly or freed.
 const ambiguous=await make(await newDir('ambiguous-delete')),aRoom=room();await ambiguous.register(aRoom);await ambiguous.confirmCreated(aRoom);await ambiguous.requestStop(aRoom);provider.failDelete=true;assert.equal(await ambiguous.tick(),'stopping');provider.failDelete=false;
 const beforeRetry=provider.calls.filter(c=>c[0]==='delete'&&c[1]===aRoom.roomId).length;now+=1000;assert.equal(await ambiguous.tick(),'stopping');assert.equal(provider.calls.filter(c=>c[0]==='delete'&&c[1]===aRoom.roomId).length,beforeRetry);assert.equal(await ambiguous.acknowledgeClosed(aRoom),false);
 const noProject=await make(await newDir('not-dedicated'),{isolation:'verified-fixture',inspectProjectEmpty:async()=>true});assert.equal(await noProject.register(room()),null);
 // Unsafe/missing journal cannot be silently initialized; legacy JSON lacked
 // issued roster and therefore requires manual reviewed reconciliation.
 const lostDirectory=await newDir('lost-journal'),lost=await make(lostDirectory);await lost.register(room());await lost.close();await unlink(join(lostDirectory,'live-stop.sqlite'));await assert.rejects(()=>make(lostDirectory),/lost independent control journal/);const legacyDirectory=await newDir('legacy');const legacy=await make(legacyDirectory);await legacy.close();await writeFile(join(legacyDirectory,'live-stop.json'),'null');await assert.rejects(()=>make(legacyDirectory),/Legacy sentinel record/);
 provider.isolation='unverified';const blocked=await make(await newDir('unverified'));assert.equal(await blocked.register(room()),null);
 console.log('PASS independent durable stop sentinel: pre-sign opaque roster, exact one-time ACK and actual process-crash fence, stale/late sign rejection, canonical outage + deadline, revoked original/refreshed/departed and abandoned identities before delete, partial failures retain slot, delete ACK + stable exact/project-wide zero samples, late creation/cleanup lease fencing, no room reuse or token/member persistence; synthetic provider only.');
}finally{for(const s of handles)await s.close().catch(()=>{});await rm(base,{recursive:true,force:true});}
