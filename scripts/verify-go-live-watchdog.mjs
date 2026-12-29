// Real PGlite schema and transactions, entirely synthetic account/room records;
// independently modeled provider. No network, SDK keys, media or production data.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID,createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {registerHooks} from 'node:module';
registerHooks({resolve(specifier,ctx,next){return next(ctx.parentURL?.includes('/src/lib/')&&/^\.\/[a-z0-9-]+$/.test(specifier)?specifier+'.ts':specifier,ctx);}});
process.env.ADMIN_HANDLES='liveowner';
const {reserveLiveRoomInTransaction,admitLiveParticipantInTransaction,approveLiveGuestInTransaction,pauseLivePilotInTransaction}=await import('../src/lib/go-live-reservations.ts');
const {runLiveWatchdogCycle,runLiveWatchdogLoop,requestLiveRoomStopInTransaction,requestLiveParticipantRevocationInTransaction}=await import('../src/lib/go-live-watchdog.ts');
const {liveKitRoomControlAdapter,createLiveKitWatchdogProvider}=await import('../src/lib/go-live-provider.ts');
const {LIVE_WORKER_HEALTH_MS,LIVE_WORKER_LEASE_MS}=await import('../src/lib/go-live-worker-health.ts');
const db=new PGlite(),tx=fn=>db.transaction(t=>fn(async(s,p=[])=> (await t.query(s,p)).rows));
const exec=(s,p=[])=>db.query(s,p);
const one=async(s,p=[])=> (await exec(s,p)).rows[0];
let now=Date.UTC(2027,0,2,12),monthIndex=0;
const clock=()=>new Date(now),advance=ms=>{now+=ms;};
const workerId=randomUUID(),worker2=randomUUID();
const pauseFlag=async v=>exec('update go_live_pilot_guard set paused=$1',[v]);
function mockProvider(){
 const rooms=new Map(),calls=[],opts={},revoked=new Map(),routing=new Map();
 const provider={rooms,calls,opts,revoked,isolation:'verified-fixture',dedicatedProject:'verified-fixture',
  async probe(){calls.push(['probe']);if(opts.probeError)throw Error('fixture probe unavailable');},
  async createRoom(id){calls.push(['create',id]);if(opts.beforeCreate)await opts.beforeCreate();if(opts.createError)throw Error('unknown create');rooms.set(id,{maxParticipants:27,recording:false,participants:[]});},
  async inspectRoom(id){calls.push(['inspect',id]);if(opts.inspectError)throw Error('unknown inspect');return rooms.get(id)??null;},
  async inspectProjectEmpty(){calls.push(['inspectProject']);if(opts.projectError)throw Error('unknown project listing');return !opts.projectNonzero&&rooms.size===0;},
  async revokeParticipant(id,identity,cutoff){calls.push(['revoke',id,identity,cutoff.toISOString()]);if(opts.revokeError||opts.revokeOnlyError===identity)throw Error('unknown revoke');revoked.set(id+':'+identity,cutoff.getTime());const r=rooms.get(id);if(r)r.participants=r.participants.filter(p=>p.identity!==identity);},
  async deleteRoom(id){calls.push(['delete',id]);if(opts.deleteError||(!rooms.has(id)&&!opts.allowAbsentDelete))throw Error('unknown or already absent');rooms.delete(id);routing.set(id,now+350);if(opts.deleteAckLost)throw Error('delete succeeded but response lost');},
  // Model stale routing accepting previously unrevoked old JWT briefly even
  // after ListRooms reports absence; explicit cutoff rejects older sessions.
  tryOldJoin(id,identity,nbfMs){return (rooms.has(id)||(routing.get(id)??0)>now)&&nbfMs>=(revoked.get(id+':'+identity)??0);}
 };
 let rec=null,receipt=null;
 const same=x=>rec&&x.roomId===rec.roomId&&x.leaseId===rec.leaseId&&x.generationId===rec.generationId&&x.deadlineMs===rec.deadlineMs;
 const value=()=>rec?{roomId:rec.roomId,leaseId:rec.leaseId,generationId:rec.generationId,deadlineMs:rec.deadlineMs,state:rec.state,createdAck:rec.createdAck,heartbeatUntilMs:rec.heartbeatUntilMs,revocations:[...rec.revocations.values()],registeredIdentities:rec.roster.size,deleteAckMs:rec.deleteAckMs,absenceFirstMs:rec.absenceFirstMs,absenceLastMs:rec.absenceLastMs,absenceConfirmedAtMs:rec.absenceConfirmedAtMs,projectAbsenceVerified:rec.state==='closed'}:receipt;
 provider.sentinel={isolation:'verified-fixture',opts:{},
  note(identity){assert.ok(rec);rec.roster.add(identity);},
  async register(x){calls.push(['arm',x.roomId]);if(this.opts.armError)return null;if(rec)return same(x)?value():null;rec={...x,state:'armed',createdAck:false,heartbeatUntilMs:Math.min(x.deadlineMs,now+8000),roster:new Set(),revocations:new Map(),deleteAckMs:null,absenceFirstMs:null,absenceLastMs:null,absenceConfirmedAtMs:null};return value();},
  async confirmCreated(x){calls.push(['confirm',x.roomId]);if(!same(x)||this.opts.confirmError)return null;rec.createdAck=true;return value();},
  async heartbeat(x){if(!same(x)||rec.state!=='armed'||rec.heartbeatUntilMs<=now||rec.deadlineMs<=now)return null;rec.heartbeatUntilMs=Math.min(rec.deadlineMs,now+8000);return value();},
  async requestStop(x){if(!same(x))return null;if(rec.state!=='closed')rec.state='stopping';return value();},
  async status(x){return same(x)?value():receipt&&receipt.roomId===x.roomId?receipt:null;},
  async acknowledgeClosed(x){if(same(x)&&rec.state==='closed'){
   if(now-rec.absenceLastMs>5000||await provider.inspectRoom(rec.roomId)!==null||!(await provider.inspectProjectEmpty()))return false;
   const closed=value(),digest=v=>createHash('sha256').update(v.sort().join('\n')).digest('hex');
   receipt={...closed,retired:true,retiredAtMs:now,issuedRosterDigest:digest([...rec.roster]),revocationDigest:digest(closed.revocations.map(v=>v.participantId+':'+v.cutoffMs+':'+v.confirmedAtMs)),allRevocationsAcknowledged:true,revocations:[]};rec=null;
   if(this.opts.afterAck)await this.opts.afterAck();
   if(this.opts.ackThrowOnce){this.opts.ackThrowOnce=false;throw Error('retirement receipt response lost');}return true;
  }return !!receipt&&receipt.roomId===x.roomId&&await provider.inspectRoom(x.roomId)===null&&await provider.inspectProjectEmpty()===true;},
  async step(){
   if(!rec)return 'idle';if(rec.state==='armed'&&(rec.heartbeatUntilMs<=now||rec.deadlineMs<=now))rec.state='stopping';
   if(rec.state==='armed')return rec.state;
   if(!rec.deleteAckMs){
    for(const id of rec.roster){if(rec.revocations.has(id))continue;const cutoffMs=(Math.floor(now/1000)+10)*1000;try{await provider.revokeParticipant(rec.roomId,id,new Date(cutoffMs));rec.revocations.set(id,{participantId:id,cutoffMs,confirmedAtMs:now});}catch{}}
    if(rec.revocations.size!==rec.roster.size)return 'stopping';
    try{await provider.deleteRoom(rec.roomId);rec.deleteAckMs=now;}catch{return 'stopping';}
   }
   let absent=false,empty=false;try{absent=await provider.inspectRoom(rec.roomId)===null;empty=await provider.inspectProjectEmpty();}catch{rec.state='stopping';rec.absenceFirstMs=rec.absenceLastMs=rec.absenceConfirmedAtMs=null;return 'stopping';}
   if(!absent){rec.state='stopping';rec.deleteAckMs=null;rec.absenceFirstMs=rec.absenceLastMs=rec.absenceConfirmedAtMs=null;rec.revocations.clear();return 'stopping';}
   if(!empty||now<Math.max(rec.deleteAckMs,...[...rec.revocations.values()].map(v=>v.cutoffMs))){rec.state='stopping';rec.absenceFirstMs=rec.absenceLastMs=rec.absenceConfirmedAtMs=null;return 'stopping';}
   if(rec.absenceFirstMs===null||now-rec.absenceLastMs>5000){rec.state='stopping';rec.absenceFirstMs=now;rec.absenceConfirmedAtMs=null;}
   rec.absenceLastMs=now;
   if(now-rec.absenceFirstMs>=15000&&rec.createdAck&&provider.isolation==='verified-fixture'&&provider.dedicatedProject==='verified-fixture'){rec.absenceConfirmedAtMs=now;rec.state='closed';return 'closed';}
   return 'stopping';
  }
 };
 return provider;
}
const tick=(provider,id=workerId)=>runLiveWatchdogCycle({transaction:tx,provider,sentinel:provider.sentinel,workerId:id,clock});
async function settle(provider,roomId,max=36){
 for(let t=0;t<max;t++){await provider.sentinel.step();const state=await tick(provider);if(state==='closed')return state;assert.equal(await roomStatus(roomId),'stopping');advance(2100);}
 return 'stopping';
}
async function member(name,role='user',age='adult',visibility='public'){
 const id=randomUUID(),sessionId=randomUUID();
 await exec('insert into users(id,handle,display_name,email,password_hash,role,visibility,age_band,age_declared_at) values($1,$2,$2,$3,$4,$5,$6,$7,$8)',[id,name,name+'@fixture.invalid','fixture-no-password',role,visibility,age,clock().toISOString()]);
 await exec('insert into sessions(id,user_id,token_hash,created_at,last_seen_at) values($1,$2,$3,$4,$4)',[sessionId,id,randomUUID(),clock().toISOString()]);return {id,sessionId};
}
const reserve=(u,topic='Synthetic room')=>tx(q=>reserveLiveRoomInTransaction(q,u.id,u.sessionId,topic,clock()));
const admit=(u,id)=>tx(q=>admitLiveParticipantInTransaction(q,{roomId:id,userId:u.id,sessionId:u.sessionId},clock()));
const roomStatus=async(id)=>(await one('select status from go_live_rooms where id=$1',[id])).status;
const control=async(id)=>one('select phase,stop_reason,close_verified_at from go_live_room_control where room_id=$1',[id]);
const stop=id=>tx(q=>requestLiveRoomStopInTransaction(q,id,clock()));
async function fresh(){
 // Move to independent future monthly bucket with fresh synthetic users.
 now=Date.UTC(2027,monthIndex++,2,12);
 const host=await member('host'+monthIndex),guest=await member('guest'+monthIndex),aud=await member('aud'+monthIndex),other=await member('other'+monthIndex);
 await exec('delete from podcast_creator_slot');const generation=randomUUID();
 await exec('insert into podcast_creator_slot(slot,user_id,enrollment_id) values(1,$1,$2)',[host.id,generation]);
 await pauseFlag(false);
 const p=mockProvider();assert.equal(await tick(p),'healthy');
 return {host,guest,aud,other,generation,p};
}
async function live(f){
 const r=await reserve(f.host);assert.equal(r.ok,true);let id=r.id;
 assert.equal(await admit(f.host,id),null);
 assert.equal(await tick(f.p),'healthy');assert.equal(await roomStatus(id),'running');assert.equal((await control(id)).phase,'open');
 const h=await admit(f.host,id);assert.equal(h.role,'host');
 assert.equal(await tx(q=>approveLiveGuestInTransaction(q,{roomId:id,hostId:f.host.id,sessionId:f.host.sessionId,guestId:f.guest.id},clock())),true);
 const g=await admit(f.guest,id),a=await admit(f.aud,id);assert.equal(g.role,'guest');assert.equal(a.role,'audience');
 for(const x of [h,g,a])f.p.sentinel.note(x.participantId);
 assert.ok(f.p.calls.findIndex(c=>c[0]==='arm')<f.p.calls.findIndex(c=>c[0]==='create'));assert.ok(f.p.calls.findIndex(c=>c[0]==='create')<f.p.calls.findIndex(c=>c[0]==='confirm'));
 f.p.rooms.get(id).participants=[{identity:h.participantId,publishing:true,scopeSafe:true},{identity:g.participantId,publishing:true,scopeSafe:true},{identity:a.participantId,publishing:false,scopeSafe:true}];
 assert.equal(await tick(f.p),'healthy');
 return {id,h,g,a};
}
async function assertClosed(id){
 assert.equal(await roomStatus(id),'closed');assert.equal((await control(id)).phase,'closed');assert.ok((await control(id)).close_verified_at);
 const closed=await one('select host_id,host_session_id,creator_generation,topic from go_live_rooms where id=$1',[id]);
 assert.deepEqual(closed,{host_id:null,host_session_id:null,creator_generation:null,topic:'Closed live room'});
 for(const table of ['go_live_admissions','go_live_guest_grant','go_live_provider_revocations','go_live_participant_leave_intents','go_live_issued_participants'])assert.equal((await one('select count(*)::int n from '+table+' where room_id=$1',[id])).n,0);
}
try{
 for(const file of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())await db.exec(await readFile(join('migrations',file),'utf8'));
 await pauseFlag(false);
 const unverified=mockProvider();unverified.isolation='unverified';assert.equal(await tick(unverified),'unavailable');assert.equal(unverified.calls.length,0);
 const f=await fresh(),r=await live(f);
 const quota=await one('select reserved_minutes,reserved_bytes,rooms_started from go_live_month_budget where month=$1',[clock().toISOString().slice(0,7)]);
 // Admission fails immediately when explicit stop becomes durable, even before external I/O.
 assert.equal(await stop(r.id),true);assert.equal(await admit(f.other,r.id),null);
 // Partial exact revocation must not cause ANY DeleteRoom. Retain opaque
 // ledger even if user/account/admission is removed while stopping.
 const oldNbf=now;
 await exec('delete from go_live_admissions where id=$1',[r.a.participantId]);
 assert.equal((await one('select count(*)::int n from go_live_issued_participants where room_id=$1',[r.id])).n,3);
 await assert.rejects(exec('delete from go_live_issued_participants where room_id=$1',[r.id]));
 f.p.opts.revokeOnlyError=r.a.participantId;f.p.opts.inspectError=true;
 assert.equal(await tick(f.p),'stopping');await f.p.sentinel.step();
 assert.equal(await roomStatus(r.id),'stopping');assert.equal((await reserve(f.host)).reason,'watchdog_unavailable');
 assert.equal(f.p.calls.filter(x=>x[0]==='delete').length,0);
 assert.equal(f.p.tryOldJoin(r.id,r.a.participantId,oldNbf),true,'unrevoked stale identity remains a risk, hold shutdown');
 f.p.opts.revokeOnlyError=null;f.p.opts.inspectError=false;advance(2100);
 assert.equal(await f.p.sentinel.step(),'stopping');
 const deleteIndex=f.p.calls.findIndex(x=>x[0]==='delete');
 assert.ok(deleteIndex>0);for(const seat of [r.h,r.g,r.a]){assert.ok(f.p.calls.slice(0,deleteIndex).some(x=>x[0]==='revoke'&&x[2]===seat.participantId));assert.equal(f.p.tryOldJoin(r.id,seat.participantId,oldNbf),false,'cutoff denies stale routing replay immediately after Delete');}
 assert.equal(f.p.tryOldJoin(r.id,randomUUID(),oldNbf),true,'fixture models propagation window despite exact room absence');
 assert.equal(await tick(f.p),'stopping');assert.equal(await roomStatus(r.id),'stopping');
 advance(2100);assert.equal(await settle(f.p,r.id),'closed');await assertClosed(r.id);
 assert.equal(f.p.calls.filter(x=>x[0]==='delete').length,1,'canonical never competes with non-idempotent sentinel delete');
 assert.deepEqual(await one('select reserved_minutes,reserved_bytes,rooms_started from go_live_month_budget where month=$1',[clock().toISOString().slice(0,7)]),quota,'no capacity refund');
 assert.equal((await reserve(f.host)).reason,'watchdog_unavailable');
 assert.equal(await tick(f.p),'healthy');
 // A 230ms unfiltered project nonzero observation between exact-empty
 // samples must break continuity. Unknown list/oversize gap also reset; an
 // unrelated provider room is never eligible for deletion/revocation.
 const stable=await fresh(),stableRoom=await live(stable),stableId=stableRoom.id;
 assert.equal(await stop(stableId),true);assert.equal(await tick(stable.p),'stopping');
 let proofAt=null;
 for(let i=0;i<20;i++){await stable.p.sentinel.step();assert.equal(await tick(stable.p),'stopping');const status=await one('select stop_delete_ack_at from go_live_room_control where room_id=$1',[stableId]);if(status.stop_delete_ack_at){proofAt=now;break;}advance(2100);}
 assert.ok(proofAt,'independent proof imported before canonical stable window');
 const unrelated=randomUUID();stable.p.rooms.set(unrelated,{maxParticipants:27,recording:false,participants:[]});
 advance(2100);assert.notEqual(await tick(stable.p),'closed');await stable.p.sentinel.step();advance(230);stable.p.rooms.delete(unrelated);
 assert.equal(await roomStatus(stableId),'stopping');assert.ok(!stable.p.calls.some(c=>(c[0]==='delete'||c[0]==='revoke')&&c[1]===unrelated));
 // Exact own room revival forces a new explicit revoke sequence + delete.
 stable.p.rooms.set(stableId,{maxParticipants:27,recording:false,participants:[]});advance(2100);
 await stable.p.sentinel.step();assert.equal(await tick(stable.p),'stopping');assert.equal(await roomStatus(stableId),'stopping');
 stable.p.opts.projectError=true;advance(2100);await stable.p.sentinel.step();assert.equal(await tick(stable.p),'stopping');stable.p.opts.projectError=false;
 advance(6000);assert.equal(await settle(stable.p,stableId),'closed');await assertClosed(stableId);
 assert.ok(stable.p.calls.filter(c=>c[0]==='delete'&&c[1]===stableId).length>=2,'own revival needs fresh delete evidence');
 // Canonical emergency delete response loss is not permission to repeat
 // DeleteRoom on an already absent room. No sentinel proof while unavailable.
 const ambiguous=await fresh(),ambRoom=await live(ambiguous);
 assert.equal(await stop(ambRoom.id),true);
 const savedStatus=ambiguous.p.sentinel.status;
 ambiguous.p.sentinel.status=async()=>null;
 ambiguous.p.opts.deleteAckLost=true;
 assert.equal(await tick(ambiguous.p),'stopping');
 const attempt=await one('select stop_delete_ack_at,stop_delete_attempt_at from go_live_room_control where room_id=$1',[ambRoom.id]);
 assert.ok(attempt.stop_delete_attempt_at);assert.equal(attempt.stop_delete_ack_at,null);assert.equal(ambiguous.p.rooms.size,0);
 advance(2100);assert.equal(await tick(ambiguous.p),'stopping');
 assert.equal(ambiguous.p.calls.filter(c=>c[0]==='delete').length,1,'no blind retry after ambiguous delete');
 assert.equal(await roomStatus(ambRoom.id),'stopping');assert.equal(await admit(ambiguous.other,ambRoom.id),null);
 // Fixture later positively observes the exact own room revived; independent
 // authority is restored and proves fresh full cutoff/delete before release.
 ambiguous.p.rooms.set(ambRoom.id,{maxParticipants:27,recording:false,participants:[]});
 ambiguous.p.opts.deleteAckLost=false;ambiguous.p.sentinel.status=savedStatus;
 advance(2100);assert.equal(await settle(ambiguous.p,ambRoom.id),'closed');await assertClosed(ambRoom.id);
 // The exact final independent ACK does not substitute for canonical final
 // dual observation. An unrelated room appearing immediately after retirement
 // keeps the canonical slot reserved, without touching unrelated resources.
 const final=await fresh(),finalRoom=await live(final);assert.equal(await stop(finalRoom.id),true);assert.equal(await tick(final.p),'stopping');
 const unrelatedFinal=randomUUID();let finalAck=false;final.p.sentinel.opts.afterAck=async()=>{finalAck=true;final.p.rooms.set(unrelatedFinal,{maxParticipants:27,recording:false,participants:[]});};
 for(let i=0;i<36&&!finalAck;i++){await final.p.sentinel.step();assert.equal(await tick(final.p),'stopping');advance(2100);}
 assert.ok(finalAck);assert.equal(await roomStatus(finalRoom.id),'stopping');assert.ok(final.p.rooms.has(unrelatedFinal));assert.ok(!final.p.calls.some(c=>(c[0]==='delete'||c[0]==='revoke')&&c[1]===unrelatedFinal));
 final.p.rooms.delete(unrelatedFinal);advance(2100);assert.equal(await settle(final.p,finalRoom.id),'closed');await assertClosed(finalRoom.id);
 // Retirement ACK succeeds independently but the canonical response is
 // lost. Retry exact retired descriptor + persisted cutoff digest, no second
 // DeleteRoom and no raw retired identity records required.
 const crash=await fresh(),crashRoom=await live(crash);
 assert.equal(await stop(crashRoom.id),true);assert.equal(await tick(crash.p),'stopping');
 crash.p.sentinel.opts.ackThrowOnce=true;
 for(let i=0;i<36&&crash.p.sentinel.opts.ackThrowOnce;i++){await crash.p.sentinel.step();assert.equal(await tick(crash.p),'stopping');advance(2100);}
 assert.equal(crash.p.sentinel.opts.ackThrowOnce,false,'retirement response loss exercised');
 assert.equal(await roomStatus(crashRoom.id),'stopping');
 const persisted=await one('select stop_delete_ack_at,stop_roster_digest,sentinel_close_ack_at from go_live_room_control where room_id=$1',[crashRoom.id]);
 assert.ok(persisted.stop_delete_ack_at&&persisted.stop_roster_digest);assert.equal(persisted.sentinel_close_ack_at,null);
 advance(2100);assert.equal(await settle(crash.p,crashRoom.id),'closed');await assertClosed(crashRoom.id);
 assert.equal(crash.p.calls.filter(c=>c[0]==='delete').length,1);
 // Each eligibility loss independently forces whole-room stop and confirmed delete.
 for(const scenario of ['creator','session','private','suspended','age','block','mute','deadline','pause','stale','unknown-provider','unauthorized-publisher','missing-host']){
  const x=await fresh(),a=await live(x);
  switch(scenario){
   case 'creator':await exec('update podcast_creator_slot set enrollment_id=$1',[randomUUID()]);break;
   case 'session':await exec('update sessions set revoked_at=$1 where id=$2',[clock().toISOString(),x.aud.sessionId]);break;
   case 'private':await exec("update users set visibility='approved' where id=$1",[x.guest.id]);break;
   case 'suspended':await exec('update users set suspended=true where id=$1',[x.guest.id]);break;
   case 'age':await exec("update users set age_band='ineligible' where id=$1",[x.aud.id]);break;
   case 'block':await exec('insert into blocks(blocker_id,blocked_id) values($1,$2)',[x.aud.id,x.guest.id]);break;
   case 'mute':await exec('insert into mutes(muter_id,muted_id) values($1,$2)',[x.guest.id,x.aud.id]);break;
   case 'deadline':advance(30*60_000);break;
   case 'pause':await tx(pauseLivePilotInTransaction);break;
   case 'stale':advance(LIVE_WORKER_HEALTH_MS+1);assert.equal(await admit(x.other,a.id),null);break;
   case 'unknown-provider':x.p.opts.inspectError=true;break;
   case 'unauthorized-publisher':x.p.rooms.get(a.id).participants[2].publishing=true;break;
   case 'missing-host':
    // Keep polling fresh but host has stopped appearing; only initial grace.
    x.p.rooms.get(a.id).participants.shift();for(let t=0;t<8;t++){advance(5000);assert.equal(await tick(x.p),'healthy');}advance(5000);break;
  }
  assert.equal(await tick(x.p),'stopping');
  if(scenario==='unknown-provider')x.p.opts.inspectError=false;
  advance(2100);assert.equal(await settle(x.p,a.id),'closed',scenario);await assertClosed(a.id);assert.ok(x.p.calls.some(c=>c[0]==='delete'&&c[1]===a.id));
  if(scenario==='deadline')assert.equal((await control(a.id)).stop_reason,'deadline');
  if(scenario==='stale')assert.equal((await control(a.id)).stop_reason,'worker_stale');
  if(scenario==='missing-host')assert.equal((await control(a.id)).stop_reason,'host_absent');
  if(scenario==='unauthorized-publisher')assert.equal((await control(a.id)).stop_reason,'provider_unknown');
 }
 // Provider policy lost even after successful room deletion: closure is not
 // verified until a separately verified adapter confirms absent/no recreation.
 const y=await fresh(),b=await live(y);
 y.p.isolation='unverified';assert.equal(await tick(y.p),'stopping');assert.equal(await roomStatus(b.id),'stopping');await y.p.sentinel.step();assert.equal(y.p.rooms.has(b.id),false);
 advance(2100);y.p.isolation='verified-fixture';assert.equal(await settle(y.p,b.id),'closed');await assertClosed(b.id);
 // Deliberate audience/guest Leave is immediately durable and seats remain
 // spent. Exact revocation+absence preserves the host room. Confirmed
 // departed accounts can subsequently sign out without stopping the room.
 const leaveFixture=await fresh(),leaveRoom=await live(leaveFixture);
 const leave=participantId=>tx(q=>requestLiveParticipantRevocationInTransaction(q,{roomId:leaveRoom.id,participantId},clock()));
 assert.equal(await leave(leaveRoom.h.participantId),false);
 assert.equal(await leave(randomUUID()),false);
 assert.equal(await leave(leaveRoom.a.participantId),true);assert.equal(await leave(leaveRoom.a.participantId),true);
 assert.equal(await admit(leaveFixture.aud,leaveRoom.id),null);
 assert.equal(await tick(leaveFixture.p),'healthy');assert.equal(await roomStatus(leaveRoom.id),'running');
 assert.ok((await one('select confirmed_at from go_live_participant_leave_intents where room_id=$1 and participant_id=$2',[leaveRoom.id,leaveRoom.a.participantId])).confirmed_at);
 assert.equal(await admit(leaveFixture.aud,leaveRoom.id),null);
 assert.equal((await one('select count(*)::int n from go_live_admissions where room_id=$1',[leaveRoom.id])).n,3);
 await exec('update sessions set revoked_at=$1 where id=$2',[clock().toISOString(),leaveFixture.aud.sessionId]);assert.equal(await tick(leaveFixture.p),'healthy');
 assert.equal(await leave(leaveRoom.g.participantId),true);assert.equal(await tick(leaveFixture.p),'healthy');
 assert.equal(await admit(leaveFixture.guest,leaveRoom.id),null);
 // Cloud stale token replay is not assumed impossible; mock unexpected
 // returned departed participant forces conservative entire-room stop.
 leaveFixture.p.rooms.get(leaveRoom.id).participants.push({identity:leaveRoom.a.participantId,publishing:false,scopeSafe:true});
 assert.equal(await tick(leaveFixture.p),'stopping');advance(2100);assert.equal(await settle(leaveFixture.p,leaveRoom.id),'closed');await assertClosed(leaveRoom.id);
 // A failed exact participant removal never permits continued live room.
 const failedLeave=await fresh(),failedRoom=await live(failedLeave);
 assert.equal(await tx(q=>requestLiveParticipantRevocationInTransaction(q,{roomId:failedRoom.id,participantId:failedRoom.a.participantId},clock())),true);
 failedLeave.p.opts.revokeError=true;failedLeave.p.opts.deleteError=true;
 assert.equal(await tick(failedLeave.p),'stopping');
 assert.equal(await admit(failedLeave.aud,failedRoom.id),null);
 await failedLeave.p.sentinel.step();assert.equal(failedLeave.p.calls.filter(c=>c[0]==='delete').length,0);failedLeave.p.opts.deleteError=false;failedLeave.p.opts.revokeError=false;advance(2100);assert.equal(await settle(failedLeave.p,failedRoom.id),'closed');await assertClosed(failedRoom.id);
 // Normal supervised shutdown stops and reconciles live room without
 // leaving fresh admission health behind.
 const loopFixture=await fresh(),loopRoom=await live(loopFixture),cancel=new AbortController();
 await runLiveWatchdogLoop({transaction:tx,provider:loopFixture.p,sentinel:loopFixture.p.sentinel,workerId,clock,signal:cancel.signal,onResult(){cancel.abort();}});
 assert.equal(await roomStatus(loopRoom.id),'stopping');assert.equal((await reserve(loopFixture.host)).reason,'watchdog_unavailable');advance(2100);assert.equal(await settle(loopFixture.p,loopRoom.id),'closed');await assertClosed(loopRoom.id);
 // A stop racing after durable preparation but before provider CreateRoom
 // is rechecked under the fence; never send an unnecessary creation.
 const pre=await fresh(),preRoom=await reserve(pre.host);assert.ok(preRoom.ok);
 let transactionCalls=0;
 const stopBeforeCreate=async fn=>{const result=await tx(fn);if(++transactionCalls===1)assert.equal(await stop(preRoom.id),true);return result;};
 assert.equal(await runLiveWatchdogCycle({transaction:stopBeforeCreate,provider:pre.p,sentinel:pre.p.sentinel,workerId,clock}),'stopping');
 assert.equal(pre.p.calls.filter(c=>c[0]==='create'||c[0]==='delete'||c[0]==='arm').length,0);advance(2100);assert.equal(await settle(pre.p,preRoom.id),'closed');await assertClosed(preRoom.id);
 // A lost admission cannot recycle a used opaque seat; canonical stop
 // required while independent roster still covers the deleted identity.
 const lost=await fresh(),lostRoom=await live(lost);
 await exec('delete from go_live_admissions where id=$1',[lostRoom.a.participantId]);
 assert.equal(await admit(lost.other,lostRoom.id),null);assert.equal(await roomStatus(lostRoom.id),'stopping');
 assert.equal((await one('select count(*)::int n from go_live_issued_participants where room_id=$1',[lostRoom.id])).n,3);
 await tick(lost.p);advance(2100);assert.equal(await settle(lost.p,lostRoom.id),'closed');await assertClosed(lostRoom.id);
 // Old phase-creating worker whose RPC may arrive late. No new create attempt
 // and no closure/reuse even after absent, until independent reconciliation.
 const z=await fresh(),c=await reserve(z.host);assert.ok(c.ok);
 let entered,finish;const started=new Promise(r=>entered=r),pending=new Promise(r=>finish=r);
 z.p.opts.beforeCreate=async()=>{entered();await pending;};
 const first=tick(z.p);await started;
 assert.equal((await control(c.id)).phase,'creating');
 assert.equal(await tick(z.p,worker2),'busy');
 advance(LIVE_WORKER_LEASE_MS+1);
 assert.equal(await tick(z.p,worker2),'stopping');assert.equal(await roomStatus(c.id),'stopping');assert.equal(z.p.rooms.has(c.id),false);
 finish();assert.equal(await first,'lease_lost');assert.equal(z.p.rooms.has(c.id),true,'late provider create modeled');
 advance(2100);await z.p.sentinel.step();assert.equal(await tick(z.p,worker2),'stopping');assert.equal(z.p.rooms.has(c.id),false);assert.equal(await roomStatus(c.id),'stopping');assert.equal((await control(c.id)).phase,'creating');
 assert.equal(z.p.calls.filter(x=>x[0]==='create').length,1);assert.equal((await reserve(z.host)).reason,'watchdog_unavailable');
 // Adapter uses only exact room/opaque participant; no cloud or actual credentials.
 const log=[],sdk={
  async listRooms(names){log.push(['rooms',names]);return [];},
  async listParticipants(){throw Error('unexpected participant list');},
  async createRoom(o){log.push(['create',o]);return {sid:'synthetic',name:o.name};},
  async removeParticipant(...p){log.push(['remove',...p]);},
  async deleteRoom(...p){log.push(['delete',...p]);}
 };
 const adapter=liveKitRoomControlAdapter(sdk);assert.equal(adapter.isolation,'unverified');
 const id=randomUUID(),person=randomUUID();
 await adapter.createRoom(id);assert.equal(await adapter.inspectRoom(id),null);await adapter.revokeParticipant(id,person,clock());await adapter.deleteRoom(id);
 assert.equal(log[0][1].name,'giver-live-'+id);assert.equal(log[0][1].maxParticipants,27);assert.deepEqual(log[1],['rooms',['giver-live-'+id]]);assert.equal(log[2][2],person);assert.equal(typeof log[2][3].revokeTokenTs,'bigint');assert.equal(log[3][1],'giver-live-'+id);assert.equal(adapter.dedicatedProject,'unverified');assert.equal(await adapter.inspectProjectEmpty(),true);assert.deepEqual(log[4],['rooms',undefined]);
 await assert.rejects(adapter.deleteRoom('arbitrary'));await assert.rejects(adapter.revokeParticipant(id,'not-opaque',clock()));
 assert.throws(()=>createLiveKitWatchdogProvider({host:'https://arbitrary.invalid',apiKey:'fixture',apiSecret:'fixture'}));
 console.log('PASS: actual PGlite durable watchdog; fresh heartbeat + confirmed room gates, exact stop/revoke/delete, partial/unknown provider no release, canonical creator/session/account/block/mute/host/expiry, stale-worker fencing and ambiguous late create, immutable cleanup/no refund, official adapter exact scoped calls (synthetic only).');
}finally{await db.close();}
