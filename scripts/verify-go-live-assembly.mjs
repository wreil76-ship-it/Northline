// Direct actual orchestration functions, real disposable DB, official signed
// tokens, independently driven synthetic worker inspection. No cloud or devices.
import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {randomUUID} from 'node:crypto';import {readdir,readFile,mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {registerHooks} from 'node:module';import {TokenVerifier} from 'livekit-server-sdk';
registerHooks({resolve(s,c,n){return n(c.parentURL?.includes('/src/lib/')&&/^\.\/[a-z0-9-]+$/.test(s)?s+'.ts':s,c)}});
process.env.ADMIN_HANDLES='fixtureowner';
const {executeLiveAction,liveDirectoryInTransaction,lookupLiveGuestInTransaction,productionLiveAvailable,productionLiveServiceConfig}=await import('../src/lib/go-live-service.ts');
const {runLiveWatchdogCycle,requestLiveRoomStopInTransaction}=await import('../src/lib/go-live-watchdog.ts');
const {sendLiveMessageInTransaction,listLiveMessagesInTransaction}=await import('../src/lib/go-live-discussion.ts');
const {createLiveStopSentinel}=await import('../media-worker/live-stop-sentinel.mjs');
const {confirmedLivePresence}=await import('../src/lib/go-live-presence.ts');
const database=new PGlite(),tx=fn=>database.transaction(t=>fn(async(s,p=[])=> (await t.query(s,p)).rows));
const config={signalUrl:'wss://fixture-only.livekit.cloud/',apiKey:'local-fixture-key',apiSecret:'local-fixture-only-secret-'.repeat(3)},workerId=randomUUID();
let now=null;const clock=()=>new Date(now??Date.now()),advance=ms=>{now=(now??Date.now())+ms;};
const rooms=new Map(),calls=[],revoked=new Map(),issued=new Set();
const provider={isolation:'verified-fixture',dedicatedProject:'verified-fixture',async inspectProjectEmpty(){calls.push('inspectProject');return rooms.size===0;},async probe(){calls.push('probe')},async createRoom(id){assert.ok(!rooms.has(id));const [r]=await tx(q=>q('select deadline_at from go_live_rooms where id=$1',[id]));const armed=await sentinel.status(await independentRoom(id,new Date(r.deadline_at).toISOString()));assert.equal(armed?.state,'armed','independent registration must precede actual provider create');assert.equal(armed.createdAck,false);rooms.set(id,{maxParticipants:27,recording:false,participants:[]});calls.push('create')},async inspectRoom(id){return rooms.get(id)??null},async revokeParticipant(id,p,cutoff){const r=rooms.get(id);if(r)r.participants=r.participants.filter(x=>x.identity!==p);assert.ok(cutoff instanceof Date&&cutoff.getTime()>=clock().getTime());revoked.set(p,cutoff.getTime());calls.push('revoke')},async deleteRoom(id){assert.ok([...issued].every(p=>revoked.has(p)),'must explicitly revoke all previously issued IDs, even departed, before DeleteRoom');if(!rooms.delete(id))throw Error('Provider does not acknowledge a second delete of absent room');calls.push('delete')}};
const sentinelDirectory=await mkdtemp(join(tmpdir(),'giver-assembly-stop-'));
const sentinel=await createLiveStopSentinel({directory:sentinelDirectory,provider,clock:()=>clock().getTime()});
const independentControl={...sentinel,isolation:'verified-fixture'};config.sentinel=independentControl;
const cycle=()=>runLiveWatchdogCycle({transaction:tx,provider,workerId,clock,sentinel:independentControl});
async function independentRoom(roomId,deadlineAt){
 const [c]=await tx(q=>q('select sentinel_lease_id,sentinel_generation_id from go_live_room_control where room_id=$1',[roomId]));
 return {roomId,leaseId:c.sentinel_lease_id,generationId:c.sentinel_generation_id,deadlineMs:Date.parse(deadlineAt)};
}
try{
 for(const f of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())await database.exec(await readFile(join('migrations',f),'utf8'));
 async function member(handle,role='user'){const id=randomUUID(),sessionId=randomUUID();await database.query("insert into users(id,handle,display_name,email,password_hash,role,age_band,age_declared_at) values($1,$2,$2,$3,'synthetic',$4,'adult',now())",[id,handle,handle+'@fixture.invalid',role]);await database.query('insert into sessions(id,user_id,token_hash) values($1,$2,$3)',[sessionId,id,randomUUID()]);return{id,sessionId}};
 const host=await member('fixturehost'),guest=await member('fixtureguest'),viewer=await member('fixtureviewer'),outsider=await member('fixtureoutsider'),admin=await member('fixtureowner','moderator');await database.query('insert into podcast_creator_slot(slot,user_id) values(1,$1)',[host.id]);
 const action=(who,body,cfg=config)=>executeLiveAction(tx,who.id,who.sessionId,body,cfg,clock);
 const directory=who=>tx(q=>liveDirectoryInTransaction(q,who.id,who.sessionId,clock()));
 const send=(who,roomId,body)=>tx(q=>sendLiveMessageInTransaction(q,{actorId:who.id,sessionId:who.sessionId,roomId,body},clock()));
 assert.equal(productionLiveAvailable(),false);assert.equal(productionLiveServiceConfig(),null);
 assert.equal((await action(host,{action:'start',topic:'Fixture studio',consent:true})).status,503);
 await database.exec('update go_live_pilot_guard set paused=false');assert.equal(await cycle(),'healthy');
 assert.equal((await action(admin,{action:'start',topic:'Not approved',consent:true})).status,503);
 assert.equal((await action(host,{action:'start',topic:'Fixture studio',consent:false})).status,400);
 assert.equal((await action(host,{action:'start',topic:'Fixture studio',consent:true,role:'host'})).status,400);
 const reservation=await action(host,{action:'start',topic:'Fixture studio',consent:true});assert.equal(reservation.state,'preparing');const roomId=reservation.roomId;
 assert.equal((await action(host,{action:'join',roomId,consent:true})).state,'preparing');assert.deepEqual((await directory(viewer)).rooms,[]);assert.equal((await action(viewer,{action:'join',roomId,consent:true})).status,404);
 assert.equal(await cycle(),'healthy');
 const independent=await independentRoom(roomId,reservation.deadlineAt);
 const independentlyArmed=await sentinel.status(independent);assert.equal(independentlyArmed?.state,'armed');assert.equal(independentlyArmed.createdAck,true);
 // Synthetic integration binds the exact durable independent roster before
 // issuing any grant. Real transport deployment remains hard-disabled.
 const hostGrant=await action(host,{action:'join',roomId,consent:true});assert.equal(hostGrant.role,'host');issued.add(hostGrant.participantId);await new TokenVerifier(config.apiKey,config.apiSecret).verify(hostGrant.token);
 assert.equal((await action(viewer,{action:'join',roomId,consent:true})).status,404,'host token alone not a confirmed connected publisher');
 assert.equal((await send(host,roomId,'Not connected')).status,404);
 rooms.get(roomId).participants=[{identity:hostGrant.participantId,publishing:true,scopeSafe:true,hasMedia:true}];assert.equal(await cycle(),'healthy');
 const visible=(await directory(viewer)).rooms[0];assert.equal(visible.state,'live');assert.equal(visible.role,'audience');assert.deepEqual(visible.publishers,[{id:hostGrant.participantId,role:'host',handle:'fixturehost'}]);
 assert.ok(await sentinel.heartbeat(independent));
 const lookup=await tx(q=>lookupLiveGuestInTransaction(q,host.id,host.sessionId,roomId,'@fixtureguest',clock()));assert.equal(lookup.candidate.accountId,guest.id);
 assert.equal((await tx(q=>lookupLiveGuestInTransaction(q,viewer.id,viewer.sessionId,roomId,'@fixtureguest',clock()))).status,404);
 assert.equal((await action(host,{action:'approveGuest',roomId,guestAccountId:guest.id})).state,'guest_approved');assert.equal((await directory(guest)).rooms[0].role,'guest');
 const guestGrant=await action(guest,{action:'join',roomId,consent:true});assert.equal(guestGrant.role,'guest');const watcher=await action(viewer,{action:'join',roomId,consent:true});assert.equal(watcher.role,'audience');issued.add(guestGrant.participantId);issued.add(watcher.participantId);
 const claims=await new TokenVerifier(config.apiKey,config.apiSecret).verify(watcher.token);assert.equal(claims.video.canPublish,false);
 assert.equal((await send(viewer,roomId,'No fake attendance')).status,404);
 rooms.get(roomId).participants.push({identity:guestGrant.participantId,publishing:true,scopeSafe:true,hasMedia:true},{identity:watcher.participantId,publishing:false,scopeSafe:true,hasMedia:false});assert.equal(await cycle(),'healthy');
 assert.equal(await tx(q=>confirmedLivePresence(q,roomId,watcher.participantId,clock())),true);
 const message=await send(viewer,roomId,'Synthetic discussion');assert.equal(message.ok,true);const messages=await tx(q=>listLiveMessagesInTransaction(q,{actorId:host.id,sessionId:host.sessionId,roomId},clock()));assert.equal(messages.messages[0].body,'Synthetic discussion');
 assert.equal((await action(outsider,{action:'leave',roomId,grantId:watcher.grantId})).status,404);assert.equal((await action(viewer,{action:'leave',roomId,grantId:watcher.grantId})).state,'stop_requested');
 assert.equal((await send(viewer,roomId,'Left')).status,404);assert.equal((await action(viewer,{action:'join',roomId,consent:true})).status,404);assert.equal(await cycle(),'healthy');assert.ok(calls.includes('revoke'));assert.deepEqual((await directory(viewer)).rooms,[]);
 assert.equal((await action(guest,{action:'cancelStart',roomId})).status,404);
 // Pause a separate ordinary viewer after committed independent registration
 // but before canonical signing. Host stop must win; no delayed grant returns.
 assert.ok(await sentinel.heartbeat(independent));
 let releaseRegistration,registrationObserved;
 const registered=new Promise(r=>{registrationObserved=r}),release=new Promise(r=>{releaseRegistration=r});
 const delayedConfig={...config,sentinel:{...config.sentinel,async registerIssued(input){const ack=await sentinel.registerIssued(input);if(ack)issued.add(input.participantId);registrationObserved(ack);await release;return ack;}}};
 const delayed=action(outsider,{action:'join',roomId,consent:true},delayedConfig);
 const ack=await Promise.race([registered,new Promise((_,reject)=>setTimeout(()=>reject(Error('Independent registration not reached')),3000))]);assert.ok(ack);
 assert.equal((await action(host,{action:'leave',roomId,grantId:hostGrant.grantId})).state,'stop_requested');
 assert.equal(await tx(q=>confirmedLivePresence(q,roomId,guestGrant.participantId,clock())),false);
 // Host stop already fences canonical; independent stop also wins any late ACK.
 assert.ok(await sentinel.requestStop(independent));releaseRegistration();
 assert.equal((await delayed).ok,false,'durably registered delayed join cannot return a token after stop');
 assert.notEqual(await cycle(),'closed','no closure before independent provider proof');
 assert.equal(await sentinel.tick(),'stopping','one immediate absence cannot prove hosted closure');
 assert.equal((await database.query('select status from go_live_rooms where id=$1',[roomId])).rows[0].status,'stopping');
 assert.equal((await action(host,{action:'join',roomId,consent:true})).status,404);
 assert.equal((await action(host,{action:'start',topic:'No room reuse',consent:true})).ok,false);
 // Keep old grants fail-closed even through the known provider routing
 // propagation window; a later closed result requires independently verified
 // test-provider proof, never just the SDK DeleteRoom acknowledgement.
 let sentinelClosed=false,canonicalClosed=false,firstIndependentAt=null;
 for(let i=0;i<36;i++){
  advance(2100);const state=await sentinel.tick();
  if(state==='closed'){if(!sentinelClosed){firstIndependentAt=now;sentinelClosed=true;}}
  const canonical=await cycle();
  if(canonical==='closed'){assert.ok(sentinelClosed);assert.ok(now-firstIndependentAt>=15000,'canonical must independently sample after imported proof');canonicalClosed=true;break;}
  assert.equal((await database.query('select status from go_live_rooms where id=$1',[roomId])).rows[0].status,'stopping');
 }
 assert.ok(sentinelClosed&&canonicalClosed,'both independent and canonical stable absence required');assert.equal(rooms.size,0);assert.ok(calls.includes('delete'));
 assert.equal(calls.filter(c=>c==='delete').length,1,'one authoritative deletion, no second ambiguous delete');
 for(const grant of [hostGrant,guestGrant,watcher]){const raw=JSON.parse(Buffer.from(grant.token.split('.')[1],'base64url').toString());assert.ok(revoked.get(grant.participantId)>raw.nbf*1000,'explicit cutoff must cover original token nbf');}
 assert.equal((await database.query('select id from go_live_chat_messages where id=$1',[message.id])).rows.length,0,'worker cleanup after confirmed stop');
 assert.equal((await database.query('select participant_id from go_live_connected_presence where room_id=$1',[roomId])).rows.length,0);
 assert.deepEqual((await directory(guest)).rooms,[]);assert.equal((await action(host,{action:'start',topic:'Bad endpoint',consent:true},{...config,signalUrl:'wss://not-approved.invalid'})).status,503);
 console.log('PASS assembled start/preparing/independent arm before worker creation, confirmed active host, official grant signing, guest approval, viewer discovery/watch, presence-gated text, exact leave, delayed grant fencing, full issued roster revoked before independently acknowledged closure, no duplicate delete and closed cleanup; no real provider or device capture, production hard-off.');
}finally{await sentinel.close?.();await database.close();await rm(sentinelDirectory,{recursive:true,force:true});}
