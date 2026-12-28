import type {SqlQuery} from './db';
import {LIVE_PILOT,normalizeLiveTopic,reservationWindow,isLiveId} from './go-live-policy';
import {sessionExpired} from './limits';
import {liveWatchdogHealthyInTransaction} from './go-live-worker-health';
import {ensureLiveIssuedIdentityLocked,liveIssuedRosterConsistentLocked} from './go-live-issuance';
import {requestLiveRoomStopInTransaction} from './go-live-watchdog';
import {detectPii} from './pii';
import {publicationSafetyProblem} from './publication-safety';
import {approvedPodcastCreatorGeneration,type PodcastUploadIdentity} from './podcast-creators';

/** A transaction-only internal repository, NOT connected to a deployed route.
 * Caller must use withTransaction; the one-row DB lock serializes every attempt.
 * The activation gate remains hard-disabled until independent watchdog is proven.
 */
export async function reserveLiveRoomInTransaction(query:SqlQuery, actorId:string, sessionId:string, input:unknown, now:Date){
 const topic=normalizeLiveTopic(input),window=reservationWindow(now);
 if(!isLiveId(actorId)||!topic||detectPii(topic).length||publicationSafetyProblem(topic)||!window||!isLiveId(sessionId))return {ok:false as const, reason:'unavailable'};
 await query('select id from child_safety_hold_gate where id=1 for update');
 const guard=(await query<{paused:boolean}>('select paused from go_live_pilot_guard where singleton=true for update'))[0];
 if(!guard || guard.paused)return {ok:false as const, reason:'paused'};
 if(!await liveWatchdogHealthyInTransaction(query,now))return {ok:false as const,reason:'watchdog_unavailable'};
 const account=await activeLiveSession(query,actorId,sessionId,now);
 const generation=account?await approvedPodcastCreatorGeneration(query,account):null;
 if(!account||!generation||!isLiveId(generation))return {ok:false as const, reason:'unavailable'};
 if((await query('select id from go_live_rooms where status<>\'closed\' limit 1')).length)return {ok:false as const, reason:'busy'};
 await query('insert into go_live_month_budget(month) values($1) on conflict do nothing',[window.month]);
 const rows=await query('update go_live_month_budget set reserved_minutes=reserved_minutes+$2,reserved_bytes=reserved_bytes+$3,rooms_started=rooms_started+1 where month=$1 and reserved_minutes+$2 <= $4 and reserved_bytes+$3 <= $5 and rooms_started < $6 returning month',[window.month,LIVE_PILOT.reservationMinutes,LIVE_PILOT.reservationBytes,LIVE_PILOT.monthlyMinutes,LIVE_PILOT.monthlyBytes,LIVE_PILOT.monthlyRooms]);
 if(!rows.length)return {ok:false as const, reason:'capacity'};
 const created=(await query<{id:string}>('insert into go_live_rooms(host_id,host_session_id,creator_generation,topic,month,created_at,deadline_at) values($1,$2,$3,$4,$5,$6,$7) returning id',[account.id,sessionId,generation,topic,window.month,now.toISOString(),window.ends.toISOString()]))[0];
 if(!created)throw Error('Room reservation failed'); // transaction rollback
 return {ok:true as const,id:created.id,endsAt:window.ends.toISOString()};
}
/** Pause admissions now and retain the current slot for provider cleanup. No
 * falsely-completed states. A separate reliable worker must reconcile/remove
 * all authorized identities and confirm no provider room or usable token remains.
 */
export async function pauseLivePilotInTransaction(query:SqlQuery){
 await query('select id from child_safety_hold_gate where id=1 for update');
 await query('select paused from go_live_pilot_guard where singleton=true for update');
 await query('update go_live_pilot_guard set paused=true where singleton=true');
 const rooms=await query<{id:string}>("update go_live_rooms set status='stopping' where status in ('reserved','running','stopping') returning id");
 return rooms.map(r=>r.id);
}

/** Recheck actual mutable account/session state; don't trust a client role/ID.
 * Existing auth/session guard must be used by the eventual authenticated API.
 */
async function activeLiveSession(query:SqlQuery, actorId:string, sessionId:string, now:Date){
 if(!isLiveId(actorId)||!isLiveId(sessionId)||!Number.isFinite(now.getTime()))return null;
 const rows=await query<PodcastUploadIdentity & {created_at:string;last_seen_at:string}>(`select u.id,u.handle,u.age_band,u.visibility,u.role,u.suspended,s.created_at,s.last_seen_at from users u join sessions s on u.id=s.user_id where u.id=$1 and s.id=$2 and s.revoked_at is null for share of u,s`,[actorId,sessionId]);
 const a=rows[0]; return a&&a.age_band==='adult'&&a.visibility==='public'&&!a.suspended&&!sessionExpired(a.created_at,a.last_seen_at,now.getTime())?a:null;
}
async function liveConflict(query:SqlQuery, roomId:string, viewerId:string){
 return (await query(`with present as (
   select host_id as id from go_live_rooms where id=$1
   union select a.user_id from go_live_admissions a where a.room_id=$1 and not exists(select 1 from go_live_participant_leave_intents l where l.room_id=a.room_id and l.participant_id=a.id and l.confirmed_at is not null)
 ) select 1 from present p where p.id is not null and p.id<>$2 and (
  exists(select 1 from blocks b where (b.blocker_id=$2 and b.blocked_id=p.id) or (b.blocker_id=p.id and b.blocked_id=$2)) or
  exists(select 1 from mutes m where (m.muter_id=$2 and m.muted_id=p.id) or (m.muter_id=p.id and m.muted_id=$2))) limit 1`,[roomId,viewerId])).length>0;
}
async function liveRoomForAdmission(query:SqlQuery, id:string, now:Date){
 if(!isLiveId(id)||!Number.isFinite(now.getTime()))return null;
 await query('select id from child_safety_hold_gate where id=1 for update');
 const guard=(await query<{paused:boolean}>('select paused from go_live_pilot_guard where singleton=true for update'))[0];
 if(!guard||guard.paused||!await liveWatchdogHealthyInTransaction(query,now))return null;
 return (await query<{id:string;host_id:string|null;host_session_id:string|null;creator_generation:string|null;deadline_at:string;status:string}>(`select r.id,r.host_id,r.host_session_id,r.creator_generation,r.deadline_at,r.status from go_live_rooms r join go_live_room_control c on c.room_id=r.id where r.id=$1 and r.status='running' and c.phase='open' and c.sentinel_created_ack_at is not null and c.sentinel_heartbeat_until>$2 and r.deadline_at>$2`,[id,now.toISOString()]))[0]??null;
}
/** Only the authenticated host can grant a single guest in a running room.
 * A guest already admitted as audience must leave and join a later room: no
 * mid-room escalation, stale audience-token replacements, or grant recycling.
 */
export async function approveLiveGuestInTransaction(query:SqlQuery, input:{roomId:string;hostId:string;sessionId:string;guestId:string}, now:Date){
 const room=await liveRoomForAdmission(query,input.roomId,now);
 if(!room||room.status!=='running'||room.host_id!==input.hostId||room.host_session_id!==input.sessionId||!isLiveId(input.guestId)||input.hostId===input.guestId)return false;
 const host=await activeLiveSession(query,input.hostId,input.sessionId,now);
 if(!host||!room.creator_generation||await approvedPodcastCreatorGeneration(query,host)!==room.creator_generation)return false;
 const guest=(await query<{id:string}>("select id from users where id=$1 and age_band='adult' and visibility='public' and not suspended",[input.guestId]))[0];
 if(!guest || await liveConflict(query,room.id,guest.id) || (await query('select id from go_live_admissions where room_id=$1 and user_id=$2',[room.id,guest.id])).length)return false;
 return (await query('insert into go_live_guest_grant(room_id,guest_id) values($1,$2) on conflict do nothing returning room_id',[room.id,guest.id])).length===1;
}
/** Derive the role from DB host/guest grants, never the request. A conservative
 * lifetime admission cap counts all admissions, even if someone disconnects;
 * rejoin only via same account/session/identity, never a second seat. Expiry or
 * deletion does not release room capacity. No production token route calls this.
 */
export async function admitLiveParticipantInTransaction(query:SqlQuery, input:{roomId:string;userId:string;sessionId:string}, now:Date){
 const room=await liveRoomForAdmission(query,input.roomId,now);
 if(!room?.host_id || !room.host_session_id || !room.creator_generation || !await activeLiveSession(query,input.userId,input.sessionId,now))return null;
 if(!await liveIssuedRosterConsistentLocked(query,room.id)){await requestLiveRoomStopInTransaction(query,room.id,now);return null;}
 const host=(await query<PodcastUploadIdentity>("select id,handle,age_band,visibility,role,suspended from users where id=$1 for share",[room.host_id]))[0];
 if(!host || await approvedPodcastCreatorGeneration(query,host)!==room.creator_generation || await liveConflict(query,room.id,input.userId))return null;
 const guest=(await query<{guest_id:string|null}>('select guest_id from go_live_guest_grant where room_id=$1',[room.id]))[0];
 const role=input.userId===room.host_id?'host' as const:guest?.guest_id===input.userId?'guest' as const:'audience' as const;
 if(!await activeLiveSession(query,room.host_id,room.host_session_id,now))return null;
 if(role==='host'&&room.host_session_id!==input.sessionId)return null;
 if(role!=='host'){
  if(room.status!=='running')return null;
  const hostAdmission=(await query<{session_id:string|null}>("select session_id from go_live_admissions where room_id=$1 and role='host'",[room.id]))[0];
  if(hostAdmission?.session_id!==room.host_session_id)return null;
 }
 const previous=(await query<{id:string;session_id:string|null;role:string}>('select id,session_id,role from go_live_admissions where room_id=$1 and user_id=$2',[room.id,input.userId]))[0];
 const remainingSeconds=Math.floor((new Date(room.deadline_at).getTime()-now.getTime())/1000);
 if(remainingSeconds<1)return null;
 if(previous){
  if((await query('select participant_id from go_live_participant_leave_intents where room_id=$1 and participant_id=$2',[room.id,previous.id])).length)return null;
  if(previous.session_id!==input.sessionId||previous.role!==role)return null;
  await ensureLiveIssuedIdentityLocked(query,room.id,previous.id,now);
  return {roomId:room.id,participantId:previous.id,role,remainingSeconds};
 }
 const counts=(await query<{total:number;audience:number}>("select count(*)::int as total,count(*) filter(where role='audience')::int as audience from go_live_admissions where room_id=$1",[room.id]))[0];
 const [issued]=await query<{total:number}>('select count(*)::int total from go_live_issued_participants where room_id=$1',[room.id]);
 if(!issued||issued.total>=LIVE_PILOT.maxParticipants||!counts||counts.total>=LIVE_PILOT.maxParticipants||(role==='audience'&&counts.audience>=LIVE_PILOT.listeners))return null;
 const created=(await query<{id:string}>('insert into go_live_admissions(room_id,user_id,session_id,role) values($1,$2,$3,$4) returning id',[room.id,input.userId,input.sessionId,role]))[0];
 if(!created)throw Error('Admission insert failed');
 await ensureLiveIssuedIdentityLocked(query,room.id,created.id,now);
 return {roomId:room.id,participantId:created.id,role,remainingSeconds};
}
