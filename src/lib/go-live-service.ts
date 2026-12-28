import type {SqlQuery} from './db';
import {TokenVerifier} from 'livekit-server-sdk';
import type {LiveTransaction} from './go-live-watchdog';
import {prepareLiveIssuanceLocked,currentLiveIssuanceLocked,recordLiveMintFenceLocked,validLiveIssuanceAck,type PreparedLiveIssuance,type LiveIssuanceAck,type LiveIssuanceSentinel} from './go-live-issuance';
import {reserveLiveRoomInTransaction,admitLiveParticipantInTransaction,approveLiveGuestInTransaction} from './go-live-reservations';
import {requestLiveRoomStopInTransaction,requestLiveParticipantRevocationInTransaction} from './go-live-watchdog';
import {confirmedLivePresence} from './go-live-presence';
import {liveWatchdogHealthyInTransaction} from './go-live-worker-health';
import {signAdmittedLiveJoin} from './go-live-grants';
import {LIVE_PILOT,LIVE_ACTIVATION_SUPPORTED,isLiveId} from './go-live-policy';
import {sessionExpired} from './limits';
import {approvedPodcastCreatorGeneration,type PodcastUploadIdentity} from './podcast-creators';
const denied=(status:number,error:string)=>({ok:false as const,status,error});
export type LiveServiceConfig={signalUrl:string;apiKey:string;apiSecret:string;sentinel?:LiveIssuanceSentinel};
// Not a user-controlled URL and never a browser-configured secret. No external
// connections in this module; actual provider adapter is currently unverified.
export function validLiveSignal(config:LiveServiceConfig){
 try{const u=new URL(config.signalUrl);return u.protocol==='wss:'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.livekit\.cloud$/i.test(u.hostname)&&u.pathname==='/'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&!!config.apiKey&&!!config.apiSecret?u.origin:null;}catch{return null;}
}
const lock=async(q:SqlQuery)=>{await q('select id from child_safety_hold_gate where id=1 for update');await q('select paused from go_live_pilot_guard where singleton=true for update');};
async function current(q:SqlQuery,actorId:string,sessionId:string,now:Date){
 if(!isLiveId(actorId)||!isLiveId(sessionId)||!Number.isFinite(now.getTime()))return null;
 const [u]=await q<PodcastUploadIdentity & {created_at:string;last_seen_at:string}>(`select u.id,u.handle,u.role,u.age_band,u.visibility,u.suspended,s.created_at,s.last_seen_at from users u join sessions s on s.user_id=u.id where u.id=$1 and s.id=$2 and s.revoked_at is null for share of u,s`,[actorId,sessionId]);
 return u?.age_band==='adult'&&u.visibility==='public'&&!u.suspended&&!sessionExpired(u.created_at,u.last_seen_at,now.getTime())?u:null;
}
/** All of these are internal, transaction-only operations for isolated test and
 * eventual audited integration. No production route can pass the feature gate
 * yet. Callers derive actor/session exclusively from existing authenticated
 * guard; never take identity, role, signal host or keys from a request body. */
export async function executeLiveActionInTransaction(q:SqlQuery,actorId:string,sessionId:string,body:Record<string,unknown>,config:LiveServiceConfig,now:Date){
 const signalUrl=validLiveSignal(config);if(!signalUrl)return denied(503,'Live hosting unavailable.');
 await lock(q);if(!await current(q,actorId,sessionId,now))return denied(403,'Live hosting unavailable.');
 const action=body.action;
 if(action==='start'){
  if(body.consent!==true||Object.keys(body).some(k=>!['action','topic','consent'].includes(k)))return denied(400,'Choose a topic and explicitly consent to live hosting.');
  const r=await reserveLiveRoomInTransaction(q,actorId,sessionId,body.topic,now);return r.ok?{ok:true as const,state:'preparing' as const,roomId:r.id,deadlineAt:r.endsAt}:denied(r.reason==='busy'||r.reason==='capacity'?409:503,'Live hosting unavailable or capacity reached.');
 }
 if(!isLiveId(body.roomId))return denied(400,'Exact live room required.');const roomId=body.roomId;
 if(action==='join'){
  if(body.consent!==true||Object.keys(body).some(k=>!['action','roomId','consent'].includes(k)))return denied(400,'Explicit live consent required.');
  const [room]=await q<{host_id:string;host_session_id:string;status:string;deadline_at:string}>("select host_id,host_session_id,status,deadline_at from go_live_rooms where id=$1",[roomId]);
  if(!room)return denied(404,'Live room unavailable.');
  const own=room.host_id===actorId&&room.host_session_id===sessionId;
  if(own&&room.status==='reserved'&&new Date(room.deadline_at).getTime()>now.getTime())return {ok:true as const,state:'preparing' as const,roomId,deadlineAt:new Date(room.deadline_at).toISOString()};
  if(!own){const [host]=await q<{id:string}>("select a.id from go_live_admissions a join go_live_connected_presence p on p.participant_id=a.id and p.room_id=a.room_id where a.room_id=$1 and a.role='host' and p.has_media",[roomId]);if(!host||!await confirmedLivePresence(q,roomId,host.id,now))return denied(404,'Live room unavailable.');}
  if(config.sentinel?.isolation!=='verified-fixture')return denied(503,'Live hosting unavailable.');
  const admission=await admitLiveParticipantInTransaction(q,{roomId,userId:actorId,sessionId},now);if(!admission)return denied(404,'Live room unavailable.');
  const prepared=await prepareLiveIssuanceLocked(q,admission,now);
  // Private internal result only. Wrapper commits the immutable roster before
  // sentinel registration, then re-enters gate for actual one-time signing.
  return prepared?{ok:true as const,state:'issuance_prepared' as const,prepared}:denied(503,'Live hosting unavailable.');
 }
 if(action==='approveGuest'){
  if(!isLiveId(body.guestAccountId)||Object.keys(body).some(k=>!['action','roomId','guestAccountId'].includes(k)))return denied(400,'Choose an exact currently eligible guest.');
  const [hostSeat]=await q<{id:string}>("select id from go_live_admissions where room_id=$1 and role='host' and user_id=$2 and session_id=$3",[roomId,actorId,sessionId]);if(!hostSeat||!await confirmedLivePresence(q,roomId,hostSeat.id,now))return denied(404,'Host unavailable.');
  return await approveLiveGuestInTransaction(q,{roomId,hostId:actorId,sessionId,guestId:body.guestAccountId},now)?{ok:true as const,state:'guest_approved' as const}:denied(409,'Guest unavailable or already admitted.');
 }
 if(action==='cancelStart'){
  if(Object.keys(body).some(k=>!['action','roomId'].includes(k)))return denied(400,'Invalid stop request.');
  const [room]=await q('select id from go_live_rooms where id=$1 and host_id=$2 and host_session_id=$3 and status in (\'reserved\',\'running\',\'stopping\')',[roomId,actorId,sessionId]);
  return room&&await requestLiveRoomStopInTransaction(q,roomId,now)?{ok:true as const,state:'stop_requested' as const}:denied(404,'Live room unavailable.');
 }
 if(action==='leave'){
  if(!isLiveId(body.grantId)||Object.keys(body).some(k=>!['action','roomId','grantId'].includes(k)))return denied(400,'Exact live grant required.');
  const [a]=await q<{role:string}>('select role from go_live_admissions where room_id=$1 and id=$2 and user_id=$3 and session_id=$4',[roomId,body.grantId,actorId,sessionId]);if(!a)return denied(404,'Live admission unavailable.');
  const stopped=a.role==='host'?await requestLiveRoomStopInTransaction(q,roomId,now):await requestLiveParticipantRevocationInTransaction(q,{roomId,participantId:body.grantId},now);
  return stopped?{ok:true as const,state:'stop_requested' as const}:denied(404,'Live admission unavailable.');
 }
 return denied(400,'Unknown live action.');
}

const issuanceWait=<T>(fn:()=>Promise<T>)=>{
 let timer:ReturnType<typeof setTimeout>;
 return Promise.race([Promise.resolve().then(fn),new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(Error('Live issuance unavailable')),2500);})]).finally(()=>clearTimeout(timer));
};
async function validateMintedToken(token:string,key:string,secret:string,prepared:PreparedLiveIssuance,now:Date){
 if(typeof token!=='string'||token.length>5000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(token))throw Error('Invalid live signed grant');
 await new TokenVerifier(key,secret).verify(token);
 const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8')) as Record<string,unknown>;
 const video=claims.video as Record<string,unknown>|undefined,n=now.getTime()/1000;
 const nbf=claims.nbf,exp=claims.exp,publisher=prepared.role!=='audience';
 if(!video||claims.sub!==prepared.intent.participantId||typeof nbf!=='number'||!Number.isSafeInteger(nbf)||nbf<=0||nbf>n+5||typeof exp!=='number'||!Number.isSafeInteger(exp)||exp<=n||exp<=nbf||exp-nbf>LIVE_PILOT.joinTokenSeconds||exp>Math.floor(prepared.intent.deadlineMs/1000)+1
   ||video.room!==('giver-live-'+prepared.intent.roomId)||video.roomJoin!==true||video.canPublish!==publisher||video.canSubscribe!==true||video.canPublishData!==false||video.canUpdateOwnMetadata!==false)throw Error('Invalid exact live signed grant');
 const permitted=new Set(['room','roomJoin','canPublish','canSubscribe','canPublishData','canUpdateOwnMetadata','canPublishSources','roomCreate','roomList','roomAdmin','roomRecord','ingressAdmin','canSubscribeMetrics']);
 if(Object.keys(video).some(k=>!permitted.has(k))||['roomCreate','roomList','roomAdmin','roomRecord','ingressAdmin','canSubscribeMetrics'].some(k=>video[k]!==undefined&&video[k]!==false)||['sip','roomConfig','roomPreset','name','metadata','attributes'].some(k=>claims[k]!==undefined))throw Error('Invalid live privilege');
 const sources=video.canPublishSources;
 if(publisher?(!Array.isArray(sources)||sources.length!==2||!sources.includes('camera')||!sources.includes('microphone')):(sources!==undefined&&(!Array.isArray(sources)||sources.length!==0)))throw Error('Invalid live publication scope');
 return nbf;
}
/** Only call with the already committed preparation and exact sentinel ACK.
 * The canonical stop/leave and issuance fence share this transaction lock.
 * A timeout, failed final check or transaction rollback discards output; the
 * earlier committed roster remains for both independent revocation paths.
 */
export async function completeLiveJoinIssuanceInTransaction(q:SqlQuery,actorId:string,sessionId:string,prepared:PreparedLiveIssuance,ack:LiveIssuanceAck,config:LiveServiceConfig,clock:()=>Date){
 const signalUrl=validLiveSignal(config),sentinel=config.sentinel,n=clock(),intent=prepared.intent,roomId=intent.roomId;
 if(!signalUrl||sentinel?.isolation!=='verified-fixture'||!validLiveIssuanceAck(ack,intent,n.getTime()))return denied(503,'Live hosting unavailable.');
 await lock(q);if(!await current(q,actorId,sessionId,n)||!await currentLiveIssuanceLocked(q,intent,n))return denied(404,'Live room unavailable.');
 const [seat]=await q<{id:string;role:string}>('select id,role from go_live_admissions where room_id=$1 and id=$2 and user_id=$3 and session_id=$4',[roomId,intent.participantId,actorId,sessionId]);
 if(!seat||seat.role!==prepared.role)return denied(404,'Live room unavailable.');
 const admission=await admitLiveParticipantInTransaction(q,{roomId,userId:actorId,sessionId},n);
 if(!admission||admission.participantId!==intent.participantId||admission.role!==prepared.role)return denied(404,'Live room unavailable.');
 if(prepared.role!=='host'){
  const [host]=await q<{id:string}>("select a.id from go_live_admissions a join go_live_connected_presence p on p.participant_id=a.id and p.room_id=a.room_id where a.room_id=$1 and a.role='host' and p.has_media",[roomId]);
  if(!host||!await confirmedLivePresence(q,roomId,host.id,n))return denied(404,'Live room unavailable.');
 }
 let called=false,open=true,signed:string|null=null;
 const signer=async()=>{
  if(!open||called)throw Error('Live signing fence closed');
  called=true;
  const mintNow=clock();
  if(!validLiveIssuanceAck(ack,intent,mintNow.getTime()))throw Error('Live issuance changed');
  const remainingSeconds=Math.floor((intent.deadlineMs-Math.max(mintNow.getTime(),Date.now()))/1000);
  if(remainingSeconds<1)throw Error('Live issuance expired');
  const result=await signAdmittedLiveJoin({...admission,remainingSeconds},config.apiKey,config.apiSecret);
  if(!open)throw Error('Live signing fence closed');
  signed=result;return result;
 };
 let token:string|null;
 try{token=await issuanceWait(()=>sentinel.signRegistered(ack,signer));}finally{open=false;}
 if(!called||!token||token!==signed)throw Error('Live sentinel did not complete exact grant');
 const checkedAt=clock(),nbf=await validateMintedToken(token,config.apiKey,config.apiSecret,prepared,new Date(Math.max(checkedAt.getTime(),Date.now())));
 if(!validLiveIssuanceAck(ack,intent,checkedAt.getTime())||!await currentLiveIssuanceLocked(q,intent,checkedAt)||sentinel.isolation!=='verified-fixture')throw Error('Live issuance expired during signing');
 await recordLiveMintFenceLocked(q,intent,nbf);
 return {ok:true as const,state:'joined' as const,roomId,participantId:intent.participantId,grantId:intent.participantId,role:prepared.role,signalUrl,token,deadlineAt:new Date(intent.deadlineMs).toISOString()};
}
/** Public route orchestration. Never expose private preparation/ACK/error
 * details. All output is returned only after the complete transaction resolves.
 * Production remains hard disabled; the only accepted adapter is fixture-only.
 */
export async function executeLiveAction(transaction:LiveTransaction,actorId:string,sessionId:string,body:Record<string,unknown>,config:LiveServiceConfig,clock:()=>Date=()=>new Date()){
 try{
  const prepared=await transaction(q=>executeLiveActionInTransaction(q,actorId,sessionId,body,config,clock()));
  if(!prepared.ok||prepared.state!=='issuance_prepared')return prepared;
  const sentinel=config.sentinel;if(sentinel?.isolation!=='verified-fixture')return denied(503,'Live hosting unavailable.');
  const ack=await issuanceWait(()=>sentinel.registerIssued(prepared.prepared.intent));
  if(!validLiveIssuanceAck(ack,prepared.prepared.intent,clock().getTime()))return denied(503,'Live hosting unavailable.');
  return await transaction(q=>completeLiveJoinIssuanceInTransaction(q,actorId,sessionId,prepared.prepared,ack,config,clock));
 }catch{return denied(503,'Live hosting unavailable.');}
}
/** Live directory: no audience count/list, room IDs only after an actual host
 * media publication has been confirmed recently. Creator own preparation
 * status is private to exact host session. No provider calls to show listing. */
export async function liveDirectoryInTransaction(q:SqlQuery,actorId:string,sessionId:string,now:Date){
 await lock(q);const account=await current(q,actorId,sessionId,now);if(!account)return denied(403,'Live hosting unavailable.');
 const creator=!!await approvedPodcastCreatorGeneration(q,account);
 const [guard]=await q<{paused:boolean}>('select paused from go_live_pilot_guard where singleton=true');
 if(!guard||guard.paused||!await liveWatchdogHealthyInTransaction(q,now))return {ok:true as const,enabled:false,creator,rooms:[]};
 const [room]=await q<{id:string;host_id:string;host_session_id:string;topic:string;deadline_at:string;handle:string;status:string;creator_generation:string}>(`select r.id,r.host_id,r.host_session_id,r.topic,r.deadline_at,u.handle,r.status,r.creator_generation from go_live_rooms r join users u on u.id=r.host_id where r.status in ('reserved','running') and r.deadline_at>$1 and u.age_band='adult' and u.visibility='public' and not u.suspended`,[now.toISOString()]);
 if(!room)return {ok:true as const,enabled:true,creator,rooms:[]};
 const host=await current(q,room.host_id,room.host_session_id,now);if(!host||await approvedPodcastCreatorGeneration(q,host)!==room.creator_generation)return {ok:true as const,enabled:false,creator,rooms:[]};
 const own=room.host_id===actorId&&room.host_session_id===sessionId;
 const [left]=await q('select 1 from go_live_admissions a join go_live_participant_leave_intents l on l.room_id=a.room_id and l.participant_id=a.id where a.room_id=$1 and a.user_id=$2',[room.id,actorId]);if(left)return {ok:true as const,enabled:true,creator,rooms:[]};
 const [guest]=await q('select 1 from go_live_guest_grant where room_id=$1 and guest_id=$2',[room.id,actorId]);
 const [conflict]=await q(`with present as (select host_id id from go_live_rooms where id=$1 union select a.user_id from go_live_admissions a where a.room_id=$1 and not exists(select 1 from go_live_participant_leave_intents l where l.room_id=a.room_id and l.participant_id=a.id and l.confirmed_at is not null)) select 1 from present p where p.id is not null and p.id<>$2 and (exists(select 1 from blocks b where (b.blocker_id=$2 and b.blocked_id=p.id) or (b.blocker_id=p.id and b.blocked_id=$2)) or exists(select 1 from mutes m where (m.muter_id=$2 and m.muted_id=p.id) or (m.muter_id=p.id and m.muted_id=$2))) limit 1`,[room.id,actorId]);
 if(conflict)return {ok:true as const,enabled:true,creator,rooms:[]};
 const [hostMedia]=await q<{id:string}>("select a.id from go_live_admissions a join go_live_connected_presence p on p.participant_id=a.id and p.room_id=a.room_id where a.room_id=$1 and a.role='host' and p.has_media",[room.id]);
 const live=room.status==='running'&&!!hostMedia&&await confirmedLivePresence(q,room.id,hostMedia.id,now);
 const publishers=live?await q<{id:string;role:string;handle:string}>("select a.id,a.role,u.handle from go_live_admissions a join go_live_connected_presence p on p.participant_id=a.id and p.room_id=a.room_id join users u on u.id=a.user_id where a.room_id=$1 and a.role in ('host','guest') and p.has_media and u.age_band='adult' and u.visibility='public' and not u.suspended and not exists(select 1 from go_live_participant_leave_intents l where l.room_id=a.room_id and l.participant_id=a.id)",[room.id]):[];
 return {ok:true as const,enabled:true,creator,rooms:own||guest||live?[{id:room.id,topic:room.topic,hostHandle:room.handle,state:live?'live':room.status==='running'?'ready':'preparing',deadlineAt:new Date(room.deadline_at).toISOString(),role:own?'host':guest?'guest':'audience',listenerLimit:LIVE_PILOT.listeners,publishers}]:[]};
}
/** Keep this hard interlock: config, provider proof, independent operator
 * deployment and owner consent are not established by a synthetic worker. */
export const productionLiveAvailable=()=>LIVE_ACTIVATION_SUPPORTED;

/** No production runtime key, configuration or verified provider is approved.
 * The dormant routes cannot activate from any environment variable. */
export function productionLiveServiceConfig():LiveServiceConfig|null{return null;}
export async function lookupLiveGuestInTransaction(q:SqlQuery,actorId:string,sessionId:string,roomId:string,handle:unknown,now:Date){
 if(!isLiveId(roomId)||typeof handle!=='string'||!/^@?[A-Za-z0-9._]{3,20}$/.test(handle))return denied(400,'Enter an exact Giv’er handle.');
 await lock(q);const actor=await current(q,actorId,sessionId,now);
 if(!actor||!await liveWatchdogHealthyInTransaction(q,now))return denied(403,'Guest lookup unavailable.');
 const [room]=await q<{creator_generation:string}>("select creator_generation from go_live_rooms where id=$1 and host_id=$2 and host_session_id=$3 and status='running' and deadline_at>$4",[roomId,actorId,sessionId,now.toISOString()]);
 const [hostSeat]=await q<{id:string}>("select id from go_live_admissions where room_id=$1 and user_id=$2 and session_id=$3 and role='host'",[roomId,actorId,sessionId]);
 if(!room||await approvedPodcastCreatorGeneration(q,actor)!==room.creator_generation||!hostSeat||!await confirmedLivePresence(q,roomId,hostSeat.id,now))return denied(404,'Guest lookup unavailable.');
 const [candidate]=await q<{id:string;handle:string}>("select id,handle from users where handle=$1 and id<>$2 and age_band='adult' and visibility='public' and not suspended",[handle.replace(/^@/,'').toLowerCase(),actorId]);
 if(!candidate)return denied(404,'Guest unavailable.');
 const [conflict]=await q(`with present as (select host_id id from go_live_rooms where id=$1 union select user_id from go_live_admissions where room_id=$1) select 1 from present p where p.id is not null and p.id<>$2 and (exists(select 1 from blocks b where (b.blocker_id=$2 and b.blocked_id=p.id) or (b.blocker_id=p.id and b.blocked_id=$2)) or exists(select 1 from mutes m where (m.muter_id=$2 and m.muted_id=p.id) or (m.muter_id=p.id and m.muted_id=$2))) limit 1`,[roomId,candidate.id]);
 if(conflict||(await q('select id from go_live_admissions where room_id=$1 and user_id=$2',[roomId,candidate.id])).length||(await q('select room_id from go_live_guest_grant where room_id=$1',[roomId])).length)return denied(404,'Guest unavailable.');
 return {ok:true as const,candidate:{accountId:candidate.id,label:'@'+candidate.handle}};
}
