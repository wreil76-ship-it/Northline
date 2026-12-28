import type {SqlQuery} from './db';
import {approvedPodcastCreatorGeneration,type PodcastUploadIdentity} from './podcast-creators';
import {sessionExpired} from './limits';
import {parseAdminHandles} from './admin';
import {cleanText} from './text';
import {detectPii} from './pii';
import {publicationSafetyProblem} from './publication-safety';
import {CHILD_SAFETY_REPORT_CATEGORY,REPORT_CATEGORY_VALUES} from './report-categories';
import {isLiveId} from './go-live-policy';
import {confirmedLivePresence} from './go-live-presence';
import {requestLiveRoomStopInTransaction} from './go-live-watchdog';
import {retireClosedLiveDiscussionLocked} from './go-live-discussion-cleanup';
const LIMITS={messageChars:500,lifetimeRoomMessages:1000,perActorMinute:6,perRoomMinute:100} as const;
const fails=(status:number,error:string)=>({ok:false as const,status,error});
const gate=async(q:SqlQuery)=>{await q('select id from child_safety_hold_gate where id=1 for update');await q('select paused from go_live_pilot_guard where singleton=true for update');};
type SessionIdentity=PodcastUploadIdentity & {created_at:string,last_seen_at:string};
async function currentSession(q:SqlQuery,actorId:string,sessionId:string,now:Date){
 if(!isLiveId(actorId)||!isLiveId(sessionId)||!Number.isFinite(now.getTime()))return null;
 const [u]=await q<SessionIdentity>(`select u.id,u.handle,u.role,u.age_band,u.visibility,u.suspended,s.created_at,s.last_seen_at from users u join sessions s on s.user_id=u.id where u.id=$1 and s.id=$2 and s.revoked_at is null for share of u,s`,[actorId,sessionId]);
 return u&&u.age_band==='adult'&&!u.suspended&&!sessionExpired(u.created_at,u.last_seen_at,now.getTime())?u:null;
}
async function conflictsWithRoom(q:SqlQuery,roomId:string,actorId:string){
 return (await q(`with present as (select host_id as id from go_live_rooms where id=$1 union select a.user_id from go_live_admissions a where a.room_id=$1 and not exists(select 1 from go_live_participant_leave_intents l where l.room_id=a.room_id and l.participant_id=a.id and l.confirmed_at is not null))
 select 1 from present p where p.id is not null and p.id<>$2 and (exists(select 1 from blocks b where (b.blocker_id=$2 and b.blocked_id=p.id) or (b.blocker_id=p.id and b.blocked_id=$2)) or exists(select 1 from mutes m where (m.muter_id=$2 and m.muted_id=p.id) or (m.muter_id=p.id and m.muted_id=$2))) limit 1`,[roomId,actorId])).length>0;
}
async function admitted(q:SqlQuery,roomId:string,actorId:string,sessionId:string,now:Date,reportOnly=false){
 if(!isLiveId(roomId))return null;
 const actor=await currentSession(q,actorId,sessionId,now);if(!actor||(!reportOnly&&actor.visibility!=='public'))return null;
 const [room]=await q<{host_id:string|null;host_session_id:string|null;creator_generation:string|null;status:string;deadline_at:string}>(`select host_id,host_session_id,creator_generation,status,deadline_at from go_live_rooms where id=$1`,[roomId]);
 if(!room||!room.host_id||room.status==='reserved'||room.status==='closed'||(!reportOnly&&room.status!=='running'))return null;
 if(new Date(room.deadline_at).getTime() <= now.getTime()&&!reportOnly)return null;
 const [seat]=await q<{id:string;role:string}>('select id,role from go_live_admissions where room_id=$1 and user_id=$2 and session_id=$3',[roomId,actorId,sessionId]);
 if(!seat||(!reportOnly&&await conflictsWithRoom(q,roomId,actorId)))return null;
 // Safety referrals remain possible while a room is stopping or creator/session
 // revoked. Ordinary discussion never continues beyond the active authorization.
 if(!reportOnly){
  const [guard]=await q<{paused:boolean}>('select paused from go_live_pilot_guard where singleton=true');
  if(!guard||guard.paused||!room.host_session_id||!room.creator_generation||!await confirmedLivePresence(q,roomId,seat.id,now))return null;
  const [hostSeat]=await q<{id:string}>("select id from go_live_admissions where room_id=$1 and role='host' and session_id=$2",[roomId,room.host_session_id]);
  if(!hostSeat||!await confirmedLivePresence(q,roomId,hostSeat.id,now))return null;
  const host=await currentSession(q,room.host_id,room.host_session_id,now);
  if(!host||await approvedPodcastCreatorGeneration(q,host)!==room.creator_generation)return null;
 }
 return {actor,seat};
}
function liveText(value:unknown){
 if(typeof value!=='string'||value.length>LIMITS.messageChars)return null;
 const body=cleanText(value.normalize('NFKC'),LIMITS.messageChars).trim();
 if(!body||/@|https?:|www\.|\b[\p{L}\p{N}-]+\.(?:[\p{L}]{2,})(?:\b|\/)/iu.test(body)||detectPii(body).length||publicationSafetyProblem(body))return null;
 return body;
}
/** Draft internal operation. Not callable from the disabled route; the final
 * integration also requires the worker's fresh verified participant state. */
export async function sendLiveMessageInTransaction(q:SqlQuery,input:{roomId:string;actorId:string;sessionId:string;body:unknown},now:Date){
 const body=liveText(input.body);if(!body)return fails(422,'Use short safe text without links, mentions or personal information.');
 await gate(q);if(!await admitted(q,input.roomId,input.actorId,input.sessionId,now))return fails(404,'Live discussion unavailable.');
 const counts=(await q<{total:number;recent:number;actor_recent:number}>(`select count(*)::int total,count(*) filter(where created_at>$3::timestamptz-interval '1 minute')::int recent,count(*) filter(where author_id=$2 and created_at>$3::timestamptz-interval '1 minute')::int actor_recent from go_live_chat_messages where room_id=$1`,[input.roomId,input.actorId,now.toISOString()]))[0];
 if(!counts||counts.total>=LIMITS.lifetimeRoomMessages||counts.recent>=LIMITS.perRoomMinute||counts.actor_recent>=LIMITS.perActorMinute)return fails(429,'Discussion limit reached. Try again shortly.');
 const [row]=await q<{id:string;created_at:string}>(`insert into go_live_chat_messages(room_id,author_id,body,created_at) values($1,$2,$3,$4) returning id,created_at`,[input.roomId,input.actorId,body,now.toISOString()]);
 return {ok:true as const,id:row.id,createdAt:new Date(row.created_at).toISOString()};
}
export async function listLiveMessagesInTransaction(q:SqlQuery,input:{roomId:string;actorId:string;sessionId:string},now:Date){
 await gate(q);if(!await admitted(q,input.roomId,input.actorId,input.sessionId,now))return fails(404,'Live discussion unavailable.');
 const rows=await q<{id:string;body:string;handle:string;created_at:string;own:boolean}>(`select m.id,m.body,u.handle,m.created_at,m.author_id=$2 as own from go_live_chat_messages m join users u on u.id=m.author_id where m.room_id=$1 and not m.hidden and not m.safety_quarantined and u.age_band='adult' and u.visibility='public' and not u.suspended
 and not exists(select 1 from blocks b where (b.blocker_id=$2 and b.blocked_id=m.author_id) or (b.blocker_id=m.author_id and b.blocked_id=$2))
 and not exists(select 1 from mutes mt where (mt.muter_id=$2 and mt.muted_id=m.author_id) or (mt.muter_id=m.author_id and mt.muted_id=$2))
 and not exists(select 1 from muted_keywords k where k.user_id=$2 and position(lower(k.phrase) in lower(m.body))>0)
 order by m.created_at desc,m.id desc limit 50`,[input.roomId,input.actorId]);
 return {ok:true as const,messages:rows.reverse().map(r=>({id:r.id,body:r.body,handle:r.handle,own:r.own,createdAt:new Date(r.created_at).toISOString()}))};
}
/** Preserve one exact ordinary and one child-safety referral per target;
 * existing report profile target is linked to opaque exact live context. No
 * user-supplied evidence, media, pasted details, or copied chat text. */
export async function reportLiveInTransaction(q:SqlQuery,input:{roomId:string;actorId:string;sessionId:string;messageId?:unknown;targetParticipantId?:unknown;category:unknown},now:Date){
 const category=typeof input.category==='string'?input.category:'';
 const message=isLiveId(input.messageId),publisher=isLiveId(input.targetParticipantId);
 if(message===publisher||(input.messageId!=null&&!message)||(input.targetParticipantId!=null&&!publisher)||!REPORT_CATEGORY_VALUES.has(category))return fails(400,'Choose an exact live item and report category.');
 const child=category===CHILD_SAFETY_REPORT_CATEGORY,kind=message?'message':'publisher',target=message?input.messageId:input.targetParticipantId;
 await gate(q);if(!await admitted(q,input.roomId,input.actorId,input.sessionId,now,true))return fails(404,'Live item unavailable.');
 const [row]=message?await q<{author_id:string}>(`select m.author_id from go_live_chat_messages m join users u on u.id=m.author_id where m.room_id=$1 and m.id=$2 and ($3::boolean or not m.safety_quarantined)`,[input.roomId,target,child]):await q<{author_id:string}>(`select a.user_id as author_id from go_live_admissions a join users u on u.id=a.user_id where a.room_id=$1 and a.id=$2 and a.role in ('host','guest')`,[input.roomId,target]);
 if(!row||row.author_id===input.actorId)return fails(404,'Live item unavailable.');
 if((await q(`select 1 from go_live_report_links l join reports r on r.id=l.report_id where l.room_id=$1 and l.target_kind=$2 and l.target_key=$3 and r.reporter_id=$4 and (r.category=$5)=$6 limit 1`,[input.roomId,kind,target,input.actorId,CHILD_SAFETY_REPORT_CATEGORY,child])).length)return fails(409,'Already reported.');
 const [recent]=await q<{n:number}>(`select count(*)::int n from go_live_report_links l join reports r on r.id=l.report_id where r.reporter_id=$1 and r.created_at>$2::timestamptz-interval '1 minute'`,[input.actorId,now.toISOString()]);
 if(!recent||recent.n>=10)return fails(429,'Too many reports. Try again shortly.');
 const [report]=await q<{id:string}>(`insert into reports(reporter_id,target_type,target_user_id,category,details,created_at) values($1,'profile',$2,$3,$4,$5) returning id`,[input.actorId,row.author_id,category,child?'':kind==='message'?'Live discussion report (exact live item)':'Live publisher report (no recording)',now.toISOString()]);
 await q('insert into go_live_report_links(report_id,room_id,target_kind,target_key,message_id,stop_requested_at) values($1,$2,$3,$4,$5,$6)',[report.id,input.roomId,kind,target,message?target:null,child?now.toISOString():null]);
 if(child){
  if(message)await q('update go_live_chat_messages set hidden=true,safety_quarantined=true where id=$1',[target]);
  // Worker must pick up persisted stopping status even after crashing. No claim
  // that the provider connection already stopped; child referral never records it.
  await requestLiveRoomStopInTransaction(q,input.roomId,now);
 }
 return {ok:true as const,id:report.id,stopRequested:child};
}
async function moderator(q:SqlQuery,actorId:string,sessionId:string,now:Date){
 const actor=await currentSession(q,actorId,sessionId,now);if(!actor)return null;
 const owner=parseAdminHandles().includes(actor.handle.toLowerCase());return actor.role==='moderator'||owner?{actor,owner}:null;
}
async function liveCase(q:SqlQuery,reportId:string,who:{actor:PodcastUploadIdentity;owner:boolean}){
 if(!isLiveId(reportId))return null;
 const [r]=await q<{id:string;target_user_id:string|null;reporter_id:string|null;category:string;status:string;target_kind:string;room_id:string|null;message_id:string|null;message_body:string|null;quarantined:boolean|null;room_status:string|null;stop_requested_at:string|null}>(`select r.id,r.target_user_id,r.reporter_id,r.category,r.status,l.target_kind,l.room_id,l.message_id,case when r.category=$2 or m.safety_quarantined then null else m.body end message_body,m.safety_quarantined as quarantined,room.status as room_status,l.stop_requested_at from reports r join go_live_report_links l on l.report_id=r.id left join go_live_chat_messages m on m.id=l.message_id left join go_live_rooms room on room.id=l.room_id where r.id=$1 for update of r,l`,[reportId,CHILD_SAFETY_REPORT_CATEGORY]);
 if(!r||r.target_user_id===who.actor.id||r.reporter_id===who.actor.id||((r.category===CHILD_SAFETY_REPORT_CATEGORY||r.quarantined)&&!who.owner))return null;
 return r;
}
export async function inspectLiveReportInTransaction(q:SqlQuery,input:{reportId:string;actorId:string;sessionId:string},now:Date){
 await gate(q);const who=await moderator(q,input.actorId,input.sessionId,now);if(!who)return fails(403,'Moderator access required.');
 const r=await liveCase(q,input.reportId,who);if(!r)return fails(404,'Live report unavailable.');
 // Child case: metadata only even for owner; no underlying text access.
 const restricted=r.category===CHILD_SAFETY_REPORT_CATEGORY||r.quarantined===true;
 return {ok:true as const,report:{id:r.id,category:r.category,status:r.status,targetKind:r.target_kind,roomStatus:r.room_status,stopRequested:!!r.stop_requested_at,restricted,body:restricted?null:r.message_body}};
}
export async function actLiveReportInTransaction(q:SqlQuery,input:{reportId:string;actorId:string;sessionId:string;action:unknown;note:unknown},now:Date){
 if(!['hide_message','stop_room','dismiss','review','warn','suspend'].includes(String(input.action)))return fails(400,'Choose a live moderation action.');
 await gate(q);const who=await moderator(q,input.actorId,input.sessionId,now);if(!who)return fails(403,'Moderator access required.');
 const r=await liveCase(q,input.reportId,who);if(!r)return fails(404,'Live report unavailable.');
 if(!['open','reviewing'].includes(r.status))return fails(409,'Report closed.');
 if(r.category===CHILD_SAFETY_REPORT_CATEGORY||r.quarantined)return fails(409,'Use the restricted safeguarding process.');
 const note=typeof input.note==='string'?cleanText(input.note,240):'';
 if(input.action==='review'){
  await q("update reports set status='reviewing',moderator_id=$2 where id=$1",[r.id,input.actorId]);return {ok:true as const,outcome:'Reviewing'};
 }
 if(input.action==='stop_room'){
  if(!r.room_id||!['running','reserved','stopping'].includes(r.room_status??''))return fails(409,'Room already unavailable.');
  await requestLiveRoomStopInTransaction(q,r.room_id,now);
  await q('update go_live_report_links set stop_requested_at=coalesce(stop_requested_at,$2) where report_id=$1',[r.id,now.toISOString()]);
  await q("update reports set status='reviewing',moderator_id=$2 where id=$1",[r.id,input.actorId]);
  return {ok:true as const,outcome:'Stop requested; provider disconnection not yet confirmed.'};
 }
 if(r.stop_requested_at&&r.room_status!=='closed')return fails(409,'Wait for the provider stop to be confirmed.');
 if(note.length<4||detectPii(note).length||/@|https?:|www\./i.test(note))return fails(400,'Enter a short reason without personal information or links.');
 if(input.action==='warn'||input.action==='suspend'){
  if(!r.target_user_id)return fails(404,'Account unavailable.');
  const [target]=await q<{handle:string}>('select handle from users where id=$1 for update',[r.target_user_id]);
  if(!target)return fails(404,'Account unavailable.');
  if(input.action==='suspend'&&parseAdminHandles().includes(target.handle.toLowerCase()))return fails(403,'Configured owners cannot be suspended.');
  await q('update users set warning_note=$2 where id=$1',[r.target_user_id,note]);
  if(input.action==='suspend'){
   await q('update users set suspended=true where id=$1',[r.target_user_id]);
   await q('update sessions set revoked_at=now() where user_id=$1 and revoked_at is null',[r.target_user_id]);
   if(r.room_id&&['running','reserved','stopping'].includes(r.room_status??'')){
    await requestLiveRoomStopInTransaction(q,r.room_id,now);
    await q('update go_live_report_links set stop_requested_at=coalesce(stop_requested_at,$2) where report_id=$1',[r.id,now.toISOString()]);
    await q("update reports set status='reviewing',moderator_id=$2,moderator_note=$3 where id=$1",[r.id,input.actorId,note]);
    return {ok:true as const,outcome:'Account suspended; live stop requested, not yet confirmed.'};
   }
  }
  const outcome=input.action==='warn'?'User warned':'Account suspended';
  await q("update reports set status='resolved',outcome=$2,moderator_note=$3,moderator_id=$4,resolved_at=$5 where id=$1",[r.id,outcome,note,input.actorId,now.toISOString()]);return {ok:true as const,outcome};
 }
 if(input.action==='hide_message'){
  if(!r.message_id||r.target_kind!=='message')return fails(409,'Message unavailable.');
  const changed=await q('update go_live_chat_messages set hidden=true where id=$1 and not safety_quarantined returning id',[r.message_id]);if(!changed.length)return fails(409,'Message unavailable.');
 }
 const outcome=input.action==='hide_message'?'Live message hidden':'Dismissed';
 await q('update reports set status=$2,outcome=$3,moderator_note=$4,moderator_id=$5,resolved_at=$6 where id=$1',[r.id,input.action==='hide_message'?'resolved':'dismissed',outcome,note,input.actorId,now.toISOString()]);return {ok:true as const,outcome};
}

/** Moderators can request immediate stop without waiting for a member report.
 * The independent watchdog still owns provider confirmation. */
export async function activeLiveModerationInTransaction(q:SqlQuery,input:{actorId:string;sessionId:string},now:Date){
 await gate(q);if(!await moderator(q,input.actorId,input.sessionId,now))return fails(403,'Moderator access required.');
 const [room]=await q<{id:string;status:string;deadline_at:string}>("select id,status,deadline_at from go_live_rooms where status<>'closed' limit 1");
 return {ok:true as const,room:room?{id:room.id,status:room.status,deadlineAt:new Date(room.deadline_at).toISOString()}:null};
}
export async function requestModeratorLiveStopInTransaction(q:SqlQuery,input:{roomId:string;actorId:string;sessionId:string;confirmed:unknown},now:Date){
 if(!isLiveId(input.roomId)||input.confirmed!==true)return fails(400,'Confirm the exact live room stop.');
 await gate(q);const who=await moderator(q,input.actorId,input.sessionId,now);if(!who)return fails(403,'Moderator access required.');
 if(!await requestLiveRoomStopInTransaction(q,input.roomId,now))return fails(404,'Live room unavailable.');
 return {ok:true as const,outcome:'Stop requested; provider disconnection not yet confirmed.'};
}
/** Retire transient unreported and resolved ordinary chat only after worker
 * confirmed the room closed. Unknown or quarantined evidence is never purged
 * by this helper. Must be scheduled by the durable worker, not a browser. */
export async function cleanupClosedLiveDiscussionInTransaction(q:SqlQuery){
 await gate(q);
 return retireClosedLiveDiscussionLocked(q);
}
