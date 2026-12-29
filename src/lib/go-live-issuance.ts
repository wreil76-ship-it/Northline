import type {SqlQuery} from './db';
import {isLiveId,type LiveRole} from './go-live-policy';
import {randomUUID} from 'node:crypto';
import {liveWatchdogHealthyInTransaction} from './go-live-worker-health';
export type LiveSentinelRoom={roomId:string;leaseId:string;generationId:string;deadlineMs:number};
export type LiveIssuanceIntent=LiveSentinelRoom & {participantId:string;attemptId:string};
export type LiveIssuanceAck=LiveIssuanceIntent & {ackId:string;ackExpiresMs:number};
export type LiveSentinelStatus=LiveSentinelRoom & {state:'armed'|'stopping'|'closed';createdAck:boolean;heartbeatUntilMs:number;revocations?:{participantId:string;cutoffMs:number;confirmedAtMs:number}[];deleteAckMs?:number|null;absenceFirstMs?:number|null;absenceLastMs?:number|null;projectAbsenceVerified?:boolean;absenceConfirmedAtMs?:number|null;registeredIdentities?:number;retired?:boolean;retiredAtMs?:number;issuedRosterDigest?:string;revocationDigest?:string;allRevocationsAcknowledged?:boolean};
export type LiveIssuanceSentinel={
 readonly isolation:'verified-fixture'|'unverified';
 registerIssued(input:LiveIssuanceIntent):Promise<LiveIssuanceAck|null>;
 signRegistered(ack:LiveIssuanceAck,signer:()=>Promise<string>):Promise<string|null>;
};
export type LiveSentinelControl={
 readonly isolation:'verified-fixture'|'unverified';
 register(input:LiveSentinelRoom):Promise<LiveSentinelStatus|null>;
 heartbeat(input:LiveSentinelRoom):Promise<LiveSentinelStatus|null>;
 confirmCreated(input:LiveSentinelRoom):Promise<LiveSentinelStatus|null>;
 requestStop(input:LiveSentinelRoom):Promise<LiveSentinelStatus|null>;
 status(input:LiveSentinelRoom):Promise<LiveSentinelStatus|null>;
 acknowledgeClosed(input:LiveSentinelRoom):Promise<boolean>;
};
export type LiveSentinel=LiveIssuanceSentinel & LiveSentinelControl;
export const sameLiveSentinelRoom=(actual:LiveSentinelRoom|null|undefined,expected:LiveSentinelRoom)=>!!actual&&actual.roomId===expected.roomId&&actual.leaseId===expected.leaseId&&actual.generationId===expected.generationId&&actual.deadlineMs===expected.deadlineMs;
export const validLiveArmed=(status:LiveSentinelStatus|null|undefined,expected:LiveSentinelRoom,now:number,created:boolean)=>sameLiveSentinelRoom(status,expected)&&status?.state==='armed'&&(!created||status.createdAck===true)&&Number.isSafeInteger(status.heartbeatUntilMs)&&status.heartbeatUntilMs>now&&status.heartbeatUntilMs<=Math.min(now+8_000,expected.deadlineMs);
export function validLiveIssuanceAck(ack:LiveIssuanceAck|null|undefined,intent:LiveIssuanceIntent,now:number):ack is LiveIssuanceAck {
 return !!ack&&sameLiveSentinelRoom(ack,intent)&&ack.participantId===intent.participantId&&ack.attemptId===intent.attemptId&&isLiveId(ack.ackId)&&Number.isSafeInteger(ack.ackExpiresMs)&&ack.ackExpiresMs>now&&ack.ackExpiresMs<=Math.min(intent.deadlineMs,now+8_000);
}
/** Caller holds the canonical child-safety, pilot and worker health gates.
 * The membership row is independent of the transient admission/account mapping.
 * Record every potentially issued identity, even if downstream signing fails. */
export async function ensureLiveIssuedIdentityLocked(q:SqlQuery,roomId:string,participantId:string,now:Date){
 if(!isLiveId(roomId)||!isLiveId(participantId)||!Number.isFinite(now.getTime()))throw Error('Invalid live roster identity');
 await q('insert into go_live_issued_participants(room_id,participant_id,registered_at) select a.room_id,a.id,$3 from go_live_admissions a join go_live_rooms r on r.id=a.room_id where a.room_id=$1 and a.id=$2 and r.status=\'running\' on conflict do nothing',[roomId,participantId,now.toISOString()]);
 const [identity]=await q('select participant_id from go_live_issued_participants where room_id=$1 and participant_id=$2',[roomId,participantId]);
 if(!identity)throw Error('Live issued identity missing');
}
export type PreparedLiveIssuance={intent:LiveIssuanceIntent;role:LiveRole};
export async function prepareLiveIssuanceLocked(q:SqlQuery,admission:{roomId:string;participantId:string;role:LiveRole},now:Date):Promise<PreparedLiveIssuance|null>{
 if(!await liveWatchdogHealthyInTransaction(q,now))return null;
 const [r]=await q<{deadline_at:string;sentinel_lease_id:string;sentinel_generation_id:string;sentinel_created_ack_at:string|null;sentinel_heartbeat_until:string|null}>(`select r.deadline_at,c.sentinel_lease_id,c.sentinel_generation_id,c.sentinel_created_ack_at,c.sentinel_heartbeat_until from go_live_rooms r join go_live_room_control c on c.room_id=r.id where r.id=$1 and r.status='running' and c.phase='open'`,[admission.roomId]);
 const n=now.getTime(),deadlineMs=r?new Date(r.deadline_at).getTime():0,heartbeat=r?.sentinel_heartbeat_until?new Date(r.sentinel_heartbeat_until).getTime():0;
 if(!r||!r.sentinel_created_ack_at||!isLiveId(r.sentinel_lease_id)||!isLiveId(r.sentinel_generation_id)||deadlineMs<=n||heartbeat<=n||heartbeat>Math.min(n+8_000,deadlineMs))return null;
 await ensureLiveIssuedIdentityLocked(q,admission.roomId,admission.participantId,now);
 const [existing]=await q<{pending_attempt_id:string|null;pending_until:string|null}>('select pending_attempt_id,pending_until from go_live_issued_participants where room_id=$1 and participant_id=$2 for update',[admission.roomId,admission.participantId]);
 if(!existing)throw Error('Live issued roster missing');
 const existingUntil=existing.pending_until?new Date(existing.pending_until).getTime():0;
 const attemptId=existing.pending_attempt_id&&existingUntil>n?existing.pending_attempt_id:randomUUID();
 if(attemptId!==existing.pending_attempt_id)await q('update go_live_issued_participants set pending_attempt_id=$3,pending_until=$4 where room_id=$1 and participant_id=$2',[admission.roomId,admission.participantId,attemptId,new Date(Math.min(deadlineMs,n+8_000)).toISOString()]);
 return {intent:{roomId:admission.roomId,leaseId:r.sentinel_lease_id,generationId:r.sentinel_generation_id,deadlineMs,participantId:admission.participantId,attemptId},role:admission.role};
}
export async function currentLiveIssuanceLocked(q:SqlQuery,intent:LiveIssuanceIntent,now:Date):Promise<boolean>{
 const n=now.getTime();if(!await liveWatchdogHealthyInTransaction(q,now)||!Number.isFinite(n))return false;
 const [r]=await q<{deadline_at:string;sentinel_lease_id:string;sentinel_generation_id:string;sentinel_created_ack_at:string|null;sentinel_heartbeat_until:string;pending_attempt_id:string|null;pending_until:string|null}>(`select r.deadline_at,c.sentinel_lease_id,c.sentinel_generation_id,c.sentinel_created_ack_at,c.sentinel_heartbeat_until,i.pending_attempt_id,i.pending_until from go_live_rooms r join go_live_room_control c on c.room_id=r.id join go_live_issued_participants i on i.room_id=r.id where r.id=$1 and i.participant_id=$2 and r.status='running' and c.phase='open' for update of i`,[intent.roomId,intent.participantId]);
 return !!r&&r.sentinel_created_ack_at!==null&&r.sentinel_lease_id===intent.leaseId&&r.sentinel_generation_id===intent.generationId&&new Date(r.deadline_at).getTime()===intent.deadlineMs&&intent.deadlineMs>n&&new Date(r.sentinel_heartbeat_until).getTime()>n&&new Date(r.sentinel_heartbeat_until).getTime()<=Math.min(n+8_000,intent.deadlineMs)&&r.pending_attempt_id===intent.attemptId&&!!r.pending_until&&new Date(r.pending_until).getTime()>n;
}
export async function recordLiveMintFenceLocked(q:SqlQuery,intent:LiveIssuanceIntent,nbf:number){
 if(!Number.isSafeInteger(nbf)||nbf<=0)throw Error('Invalid live minted fence');
 const [row]=await q('update go_live_issued_participants set last_minted_nbf=greatest(coalesce(last_minted_nbf,0),$4::bigint),pending_attempt_id=null,pending_until=null where room_id=$1 and participant_id=$2 and pending_attempt_id=$3 returning participant_id',[intent.roomId,intent.participantId,intent.attemptId,nbf]);
 if(!row)throw Error('Live issued attempt changed');
}

/** A missing/transiently erased admission never frees a possibly-issued seat. */
export async function liveIssuedRosterConsistentLocked(q:SqlQuery,roomId:string){
 const [r]=await q<{consistent:boolean}>(`select
  not exists(select 1 from go_live_issued_participants i where i.room_id=$1 and not exists(select 1 from go_live_admissions a where a.room_id=i.room_id and a.id=i.participant_id))
  and not exists(select 1 from go_live_admissions a where a.room_id=$1 and not exists(select 1 from go_live_issued_participants i where i.room_id=a.room_id and i.participant_id=a.id))
  as consistent`,[roomId]);
 return r?.consistent===true;
}
