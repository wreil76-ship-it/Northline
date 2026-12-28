import {parseAdminHandles} from "./admin";
import {withTransaction,type SqlQuery} from "./db";
import {sessionExpired} from "./limits";
import {isValidHandle} from "./text";
export type PodcastUploadIdentity={id:string;handle:string;role:string;age_band?:string;visibility:string;suspended:boolean};
export type CreatorSummary={accountId:string;handle:string;status:"approved"|"ineligible"};
const eligible=(u:PodcastUploadIdentity)=>u.age_band==="adult"&&!u.suspended&&u.visibility==="public";
const configuredOwners=()=>parseAdminHandles();
const configuredUploadOwners=()=>parseAdminHandles(process.env.GIVER_PODCAST_UPLOAD_HANDLES??"").filter(h=>configuredOwners().includes(h));
const ordinary=(u:PodcastUploadIdentity)=>eligible(u)&&u.role==="user"&&!configuredOwners().includes(u.handle.toLowerCase());
export function exactPodcastCreatorHandle(value:unknown):string|null{
 if(typeof value!=="string"||value.length>24)return null;
 const raw=value.trim().replace(/^@/,"");
 if(!/^[A-Za-z0-9._]{3,20}$/.test(raw))return null;
 const handle=raw.toLowerCase();return isValidHandle(handle)?handle:null;
}
// SERVER ONLY: private immutable enrollment generation for authorization binding.
// Never return this value in a browser/client response. Caller provides current user row.
export async function approvedPodcastCreatorGeneration(q:SqlQuery,user:PodcastUploadIdentity):Promise<string|null>{
 if(!ordinary(user))return null;
 const [slot]=await q<{enrollment_id:string}>("select enrollment_id from podcast_creator_slot where slot=1 and user_id=$1",[user.id]);
 return slot?.enrollment_id??null;
}
// Narrow read-only eligibility; no owner bypass, pilot flags or generation disclosure.
// Caller supplies a freshly read canonical user row under its authorization gate.
export async function isApprovedPodcastCreator(q:SqlQuery,user:PodcastUploadIdentity):Promise<boolean>{
 return Boolean(await approvedPodcastCreatorGeneration(q,user));
}
// No role changes or handle grants. Returning the private enrollment generation
// prevents an in-flight legacy encode from surviving revoke/reapprove.
export async function podcastUploadPermission(q:SqlQuery,user:PodcastUploadIdentity):Promise<string|null>{
 if(!eligible(user))return null;
 if(configuredUploadOwners().includes(user.handle.toLowerCase()))return "configured-owner";
 return approvedPodcastCreatorGeneration(q,user);
}
async function currentOwner(q:SqlQuery,actor:string,sessionId:string){
 const [u]=await q<{handle:string;age_band:string;suspended:boolean;created_at:string;last_seen_at:string}>(
  "select u.handle,u.age_band,u.suspended,s.created_at,s.last_seen_at from users u join sessions s on s.user_id=u.id where u.id=$1 and s.id=$2 and s.revoked_at is null for share of u,s",[actor,sessionId]);
 return Boolean(u&&!u.suspended&&u.age_band==="adult"&&configuredOwners().includes(u.handle.toLowerCase())&&!sessionExpired(u.created_at,u.last_seen_at));
}
const lockGate=(q:SqlQuery)=>q("select id from child_safety_hold_gate where id=1 for update");
const selectIdentity="id,handle,role,age_band,visibility,suspended";
const summary=(u:PodcastUploadIdentity):CreatorSummary=>({accountId:u.id,handle:u.handle,status:ordinary(u)?"approved":"ineligible"});
const fail=(status:number,error:string)=>({status,error});
export async function podcastCreatorSlot(actor:string,sessionId:string){
 return withTransaction(async q=>{
  await lockGate(q);if(!await currentOwner(q,actor,sessionId))return fail(403,"Owner access required.");
  const [row]=await q<PodcastUploadIdentity>("select u.id,u.handle,u.role,u.age_band,u.visibility,u.suspended from podcast_creator_slot c join users u on u.id=c.user_id where c.slot=1");
  return {status:200,creator:row?summary(row):null};
 });
}
export async function approvePodcastCreator(actor:string,sessionId:string,handle:string){
 return withTransaction(async q=>{
  await lockGate(q);if(!await currentOwner(q,actor,sessionId))return fail(403,"Owner access required.");
  const [u]=await q<PodcastUploadIdentity>("select "+selectIdentity+" from users where handle=$1 for update",[handle]);
  if(!u||!ordinary(u))return fail(404,"That exact existing account is not eligible for the creator pilot.");
  const [slot]=await q<{user_id:string}>("select user_id from podcast_creator_slot where slot=1 for update");
  if(slot)return slot.user_id===u.id?{status:200,creator:summary(u)}:fail(409,"The one additional creator slot is occupied. Revoke that exact enrollment first.");
  await q("insert into podcast_creator_slot(slot,user_id) values(1,$1)",[u.id]);
  return {status:201,creator:summary(u)};
 });
}
export async function revokePodcastCreator(actor:string,sessionId:string,accountId:string){
 return withTransaction(async q=>{
  await lockGate(q);if(!await currentOwner(q,actor,sessionId))return fail(403,"Owner access required.");
  const [slot]=await q<{user_id:string}>("delete from podcast_creator_slot where slot=1 and user_id=$1 returning user_id",[accountId]);
  if(!slot)return fail(409,"The creator enrollment has changed. Refresh before revoking.");
  // Only unattached non-held staging is retired. Existing media, show,
  // review records and child safety preservation remain untouched.
  const cancelled=await q(`update podcast_worker_jobs j set state='failed',updated_at=now()
   from podcast_episodes e where j.user_id=$1 and e.id=j.episode_id and e.media_id is null and not e.safety_reported
    and j.state in ('reserved','receiving','queued','processing','ready')
    and not exists(select 1 from media m where m.podcast_remote_object_id=j.object_id)
   returning j.object_id`,[accountId]);
  // The existing state trigger queues exact durable purges. No worker I/O
  // under this transaction; owner can explicitly retry pending removals.
  return {status:200,creator:null,cancelledJobs:cancelled.length,remoteMediaPurgePending:cancelled.length>0};
 });
}
