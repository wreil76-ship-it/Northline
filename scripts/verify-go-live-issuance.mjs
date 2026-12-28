// Canonical preparation/ack/signing tests. Real PGlite, synthetic keys/sentinel
// only. No LiveKit service, real credentials, provider network or media.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {registerHooks} from 'node:module';
import {TokenVerifier} from 'livekit-server-sdk';
registerHooks({resolve(specifier,ctx,next){return next(ctx.parentURL?.includes('/src/lib/')&&/^\.\/[a-z0-9-]+$/.test(specifier)?specifier+'.ts':specifier,ctx);}});
const {executeLiveAction,productionLiveAvailable,productionLiveServiceConfig}=await import('../src/lib/go-live-service.ts');
const {requestLiveRoomStopInTransaction,requestLiveParticipantRevocationInTransaction}=await import('../src/lib/go-live-watchdog.ts');
const db=new PGlite(),tx=fn=>db.transaction(t=>fn(async(s,p=[])=>(await t.query(s,p)).rows));
const query=(s,p=[])=>db.query(s,p),one=async(s,p=[])=>(await query(s,p)).rows[0];
let now=Date.now(),clock=()=>new Date(now),signs=0,hook=null,unarmed=false,late=false;
const roster=new Map(),consumed=new Set(),attempts=[];
const sentinel={isolation:'verified-fixture',
 async registerIssued(input){
  // If application registration were still transaction-local, this separate
  // DB read would not see committed roster before independent ACK.
  const durable=await one('select participant_id,pending_attempt_id from go_live_issued_participants where room_id=$1 and participant_id=$2',[input.roomId,input.participantId]);
  assert.equal(durable?.pending_attempt_id,input.attemptId);attempts.push({...input});
  if(unarmed)return null;
  let a=roster.get(input.attemptId);if(!a){a={...input,ackId:randomUUID(),ackExpiresMs:Math.min(now+5000,input.deadlineMs)};roster.set(input.attemptId,a);}
  if(hook)await hook();return a;
 },
 async signRegistered(ack,signer){
  if(roster.get(ack.attemptId)?.ackId!==ack.ackId||consumed.has(ack.ackId)||ack.ackExpiresMs<=now)return null;
  consumed.add(ack.ackId);
  if(late)await new Promise(r=>setTimeout(r,2700));
  signs++;return signer();
 }
};
const config={signalUrl:'wss://fixture.livekit.cloud',apiKey:'synthetic-key',apiSecret:'synthetic-secret-fixture-not-used',sentinel};
async function member(n){
 const id=randomUUID(),sessionId=randomUUID();
 await query("insert into users(id,handle,display_name,email,password_hash,role,visibility,age_band,age_declared_at) values($1,$2,$2,$3,'fixture-no-password','user','public','adult',$4)",[id,n,n+'@fixture.invalid',clock().toISOString()]);
 await query('insert into sessions(id,user_id,token_hash,created_at,last_seen_at) values($1,$2,$3,$4,$4)',[sessionId,id,randomUUID(),clock().toISOString()]);
 return {id,sessionId};
}
const action=(who,body,conf=config,transaction=tx)=>executeLiveAction(transaction,who.id,who.sessionId,body,conf,clock);
async function healthy(roomId,hostId){
 await query('update go_live_worker_lease set verified_policy=true,healthy_until=$1',[new Date(now+8000).toISOString()]);
 if(roomId){
  await query('update go_live_room_control set sentinel_heartbeat_until=$2 where room_id=$1',[roomId,new Date(now+8000).toISOString()]);
  if(hostId)await query('update go_live_connected_presence set confirmed_at=$2 where participant_id=$1',[hostId,clock().toISOString()]);
 }
}
try{
 for(const f of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())await db.exec(await readFile(join('migrations',f),'utf8'));
 assert.equal(productionLiveAvailable(),false);assert.equal(productionLiveServiceConfig(),null);
 const host=await member('mint-host'),aud=await member('mint-aud'),left=await member('mint-left'),delayed=await member('mint-delay'),stopping=await member('mint-stop');
 await query('insert into podcast_creator_slot(slot,user_id) values(1,$1)',[host.id]);await query('update go_live_pilot_guard set paused=false');await healthy();
 const start=await action(host,{action:'start',topic:'Synthetic room',consent:true});assert.equal(start.ok,true);const roomId=start.roomId;
 const joinBody={action:'join',roomId,consent:true};
 assert.equal((await action(host,joinBody)).state,'preparing');
 await query("insert into go_live_room_control(room_id,phase,create_attempt_id,created_at,sentinel_arm_started_at,sentinel_created_ack_at,sentinel_heartbeat_until) values($1,'open',$2,$3,$3,$3,$4)",[roomId,randomUUID(),clock().toISOString(),new Date(now+8000).toISOString()]);
 await query("update go_live_rooms set status='running' where id=$1",[roomId]);
 const noSentinel=await action(host,joinBody,{...config,sentinel:undefined});assert.equal(noSentinel.ok,false);assert.equal(signs,0);
 const grant=await action(host,joinBody);assert.equal(grant.state,'joined',JSON.stringify(grant));await new TokenVerifier(config.apiKey,config.apiSecret).verify(grant.token);
 let row=await one('select participant_id,last_minted_nbf,pending_attempt_id from go_live_issued_participants where room_id=$1 and participant_id=$2',[roomId,grant.participantId]);
 assert.ok(Number(row.last_minted_nbf)>0);assert.equal(row.pending_attempt_id,null);
 await query('insert into go_live_connected_presence(room_id,participant_id,confirmed_at,has_media) values($1,$2,$3,true)',[roomId,grant.participantId,clock().toISOString()]);
 const renewal=await action(host,joinBody);assert.equal(renewal.state,'joined');assert.equal(renewal.participantId,grant.participantId);
 assert.notEqual(attempts[0].attemptId,attempts[1].attemptId);
 // No ACK means no signing but durable opaque preparation survives.
 unarmed=true;const before=signs;assert.equal((await action(aud,joinBody)).ok,false);assert.equal(signs,before);const first=attempts.at(-1);unarmed=false;
 // Successful one-time sentinel sign but canonical second transaction rolls
 // back before commit. No token returned; earlier roster remains.
 let txn=0;const rollback=fn=>tx(async q=>{const v=await fn(q);if(++txn===2)throw Error('synthetic commit failure');return v;});
 const rolled=await action(aud,joinBody,config,rollback);assert.equal(rolled.ok,false);assert.equal(rolled.token,undefined);assert.equal(attempts.at(-1).participantId,first.participantId);
 row=await one('select last_minted_nbf,pending_attempt_id from go_live_issued_participants where room_id=$1 and participant_id=$2',[roomId,first.participantId]);assert.equal(row.last_minted_nbf,null);assert.equal(row.pending_attempt_id,first.attemptId);
 const replay=await action(aud,joinBody);assert.equal(replay.ok,false);assert.equal(attempts.at(-1).attemptId,first.attemptId);
 now+=8100;await healthy(roomId,grant.participantId);
 const retry=await action(aud,joinBody);assert.equal(retry.state,'joined',JSON.stringify(retry));assert.equal(retry.participantId,first.participantId);assert.notEqual(attempts.at(-1).attemptId,first.attemptId);
 // Canonical deliberate leave between ACK and complete fences signing.
 hook=async()=>{hook=null;const i=attempts.at(-1);assert.equal(await tx(q=>requestLiveParticipantRevocationInTransaction(q,{roomId,participantId:i.participantId},clock())),true);};
 const beforeLeave=signs;const deniedLeave=await action(left,joinBody);assert.equal(deniedLeave.ok,false);assert.equal(signs,beforeLeave);assert.equal((await action(left,joinBody)).ok,false);
 // A delayed sentinel callback after canonical timeout is fenced off;
 // no token escapes and the already committed opaque roster stays.
 late=true;const delayedResult=await action(delayed,joinBody);assert.equal(delayedResult.ok,false);assert.equal(delayedResult.token,undefined);
 await new Promise(r=>setTimeout(r,350));late=false;
 const delayedId=attempts.at(-1).participantId;assert.equal((await one('select last_minted_nbf from go_live_issued_participants where room_id=$1 and participant_id=$2',[roomId,delayedId])).last_minted_nbf,null);
 // Canonical Stop committed while independent ACK was in flight. No return,
 // no stale signature; all opaque IDs remain for stop reconciliation.
 hook=async()=>{hook=null;assert.equal(await tx(q=>requestLiveRoomStopInTransaction(q,roomId,clock())),true);};
 const beforeStop=signs,deniedStop=await action(stopping,joinBody);assert.equal(deniedStop.ok,false);assert.equal(signs,beforeStop);
 assert.equal((await action(host,joinBody)).ok,false);
 assert.equal((await one('select count(*)::int n from go_live_issued_participants where room_id=$1',[roomId])).n,5);
 console.log('PASS canonical issuance: committed opaque roster before ACK; exact one-time fenced mint, renewal same identity/new attempt, unarmed denial, transaction rollback with retained roster, consumed ACK replay denial/expiry retry, Leave and Stop race denies all output; no provider network.');
}finally{await db.close();}
