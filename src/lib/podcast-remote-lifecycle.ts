// Canonical remote deletion permits. No worker credentials, account identity or media
// content is stored here. All callers must have already authorized the removal.
import { randomBytes } from "node:crypto";
import { hashToken } from "./crypto";
import { sql, sqlOne, withTransaction, type SqlQuery } from "./db";
import { purgeRemotePodcast } from "./podcast-worker-client";
import { sessionExpired } from "./limits";
import { parseAdminHandles } from "./admin";
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const HEX=/^[0-9a-f]{64}$/;

export async function enqueueRemotePurge(query:SqlQuery,objectId:string){
 if(!UUID.test(objectId))throw Error("Invalid remote object");
 await query("select podcast_remote_enqueue($1)",[objectId]);
}
export async function remotePurgeVerified(objectId:string):Promise<boolean>{
 if(!UUID.test(objectId))return false;
 return Boolean(await sqlOne("select 1 from podcast_remote_purges where object_id=$1 and state='purged' and receipt is not null",[objectId]));
}
export async function issueRemotePurgePermit(objectId:string):Promise<string|null>{
 if(!UUID.test(objectId))return null;
 const capability=randomBytes(32).toString("hex");
 return withTransaction(async query=>{
  await query("select id from child_safety_hold_gate where id=1 for update");
  const [issued]=await query(`update podcast_remote_purges p set capability_hash=$2,capability_expires_at=now()+interval '30 seconds',
    attempts=attempts+1,updated_at=now()
    where p.object_id=$1 and p.state='pending' and (p.capability_expires_at is null or p.capability_expires_at<=now())
      and not exists(select 1 from media m where m.podcast_remote_object_id=p.object_id)
      and not exists(select 1 from podcast_worker_jobs j where j.object_id=p.object_id and j.state not in ('failed','purge_pending'))
    returning p.object_id`,[objectId,hashToken(capability)]);
  return issued?capability:null;
 });
}
export async function authorizeRemotePurge(objectId:string,capability:string):Promise<boolean>{
 if(!UUID.test(objectId)||!HEX.test(capability))return false;
 return Boolean(await sqlOne(`select 1 from podcast_remote_purges p where p.object_id=$1 and p.state='pending' and
   p.capability_hash=$2 and p.capability_expires_at>now()
   and not exists(select 1 from media m where m.podcast_remote_object_id=p.object_id)
   and not exists(select 1 from podcast_worker_jobs j where j.object_id=p.object_id and j.state not in ('failed','purge_pending'))`,[objectId,hashToken(capability)]));
}
// The receipt must have been obtained from the authenticated worker transport,
// never from an ordinary member request or a failed/404 response.
export async function completeRemotePurge(objectId:string,capability:string,receipt:string):Promise<boolean>{
 if(!UUID.test(objectId)||!HEX.test(capability)||!HEX.test(receipt))return false;
 return withTransaction(async query=>{
  await query("select id from child_safety_hold_gate where id=1 for update");
  const [updated]=await query(`update podcast_remote_purges p set state='purged',receipt=$3,purged_at=now(),updated_at=now(),
    capability_hash=null,capability_expires_at=null
    where p.object_id=$1 and p.state='pending' and p.capability_hash=$2 and p.capability_expires_at>now()
      and not exists(select 1 from media m where m.podcast_remote_object_id=p.object_id)
      and not exists(select 1 from podcast_worker_jobs j where j.object_id=p.object_id and j.state not in ('failed','purge_pending'))
    returning p.object_id`,[objectId,hashToken(capability),receipt]);
  if(updated)return true;
  // Idempotent confirmation of that exact receipt only; cannot replace a tombstone.
  return Boolean((await query("select 1 from podcast_remote_purges where object_id=$1 and state='purged' and receipt=$2",[objectId,receipt]))[0]);
 });
}
export async function pendingRemotePurges(limit=4):Promise<string[]>{
 const n=Number.isSafeInteger(limit)?Math.max(1,Math.min(4,limit)):4;
 const rows=await sql<{object_id:string}>(`select p.object_id from podcast_remote_purges p
  where p.state='pending' and (p.capability_expires_at is null or p.capability_expires_at<=now())
    and not exists(select 1 from media m where m.podcast_remote_object_id=p.object_id)
    and not exists(select 1 from podcast_worker_jobs j where j.object_id=p.object_id and j.state not in ('failed','purge_pending'))
  order by p.updated_at,p.object_id limit $1`,[n]);
 return rows.map(row=>row.object_id);
}
export async function attemptRemotePurge(objectId:string):Promise<boolean>{
 if(!UUID.test(objectId))return false;
 try{
  if(await remotePurgeVerified(objectId))return true;
  const capability=await issueRemotePurgePermit(objectId);
  if(!capability)return false;
  const result=await purgeRemotePodcast(objectId,capability);
  if(result?.id!==objectId||result.state!=="purged"||!HEX.test(result.receipt))return false;
  return await completeRemotePurge(objectId,capability,result.receipt);
 }catch{return false;}
}
// Bounded explicit retry; always returns aggregate counts, never object IDs or
// receipt values. No timer, startup task, automatic retry or provider provisioning.
export async function drainRemotePodcastPurges(limit=4){
 await withTransaction(async query=>{
  await query("select id from child_safety_hold_gate where id=1 for update");
  const jobs=await query<{object_id:string;expired:boolean;handle:string;age_band:string;visibility:string;suspended:boolean;session_created:string|null;last_seen:string|null;listed:boolean}>(`select j.object_id,j.expires_at<=now() as expired,u.handle,u.age_band,u.visibility,u.suspended,s.created_at as session_created,s.last_seen_at as last_seen,ps.listed
   from podcast_worker_jobs j join users u on u.id=j.user_id join podcast_episodes e on e.id=j.episode_id join podcast_shows ps on ps.id=e.show_id
   left join sessions s on s.id=j.session_id and s.user_id=j.user_id and s.revoked_at is null
   where j.state in ('reserved','receiving','queued','processing','ready') and e.media_id is null and not e.safety_reported
   and not exists(select 1 from media where podcast_remote_object_id=j.object_id) order by j.updated_at limit 12 for update of j`);
  const handles=parseAdminHandles(process.env.GIVER_PODCAST_UPLOAD_HANDLES??"").filter(h=>parseAdminHandles().includes(h));
  for(const job of jobs)if(job.expired||job.suspended||job.age_band!=="adult"||job.visibility!=="public"||!job.listed||!handles.includes(job.handle.toLowerCase())||!job.session_created||!job.last_seen||sessionExpired(job.session_created,job.last_seen))
   await query("update podcast_worker_jobs set state='failed',updated_at=now() where object_id=$1",[job.object_id]);
 });
 const ids=await pendingRemotePurges(limit);
 const results=await Promise.all(ids.map(attemptRemotePurge));
 const [pending]=await sql<{count:number}>("select count(*)::int as count from podcast_remote_purges where state='pending'");
 return {attempted:results.length,purged:results.filter(Boolean).length,pending:pending?.count??0};
}

