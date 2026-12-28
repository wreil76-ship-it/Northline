import { statfs } from "node:fs/promises";
import { randomBytes,randomUUID } from "node:crypto";
import { remotePodcastSelected,remotePodcastEnabled,directPodcastEnabled,REMOTE_PODCAST_LIMITS as R,remoteJobCapability,remoteCapabilityHash,queueRemotePodcast,remotePodcastStatus,headRemotePodcast,readRemotePodcastRange,type WorkerScope,type RemoteReceipt } from "./podcast-worker-client";
import { authorizeRemotePurge,attemptRemotePurge } from "./podcast-remote-lifecycle";
import { tmpdir } from "node:os";
import { parseAdminHandles } from "./admin";
import type { SessionUser } from "./auth";
import { hashToken } from "./crypto";
import { sql, withTransaction, type SqlQuery } from "./db";
import { lockChildSafetyHoldGate } from "./child-safety-holds";
import { lockedMediaStorageWouldExceed } from "./media-capacity";
import { configuredDataDir } from "./data-dir";
import { detectPii } from "./pii";
import { sessionExpired } from "./limits";
import { mediaRange } from "./media-range";
import { prunePodcastDirectBudgets } from "./podcast-direct-budget";
import { PODCAST_LIMITS as L, encodePodcast, PodcastInputError, podcastReadiness } from "./podcast-input";

export const podcastsEnabled=()=>process.env.GIVER_PODCASTS_ENABLED==="1";
export const validPodcastRef=(id:unknown):id is string=>typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
const uploadHandles=()=>parseAdminHandles(process.env.GIVER_PODCAST_UPLOAD_HANDLES??"").filter(h=>parseAdminHandles().includes(h));
export const canUploadPodcasts=(user:Pick<SessionUser,"handle"|"visibility"|"age_band"|"suspended">)=>podcastsEnabled()&&(!remotePodcastSelected()||remotePodcastEnabled())&&user.age_band==="adult"&&!user.suspended&&user.visibility==="public"&&uploadHandles().includes(user.handle.toLowerCase());
const label=(v:unknown,max:number,allowEmpty=false)=>{
 if(typeof v!=="string")return null;const s=v.normalize("NFC").trim();
 return s.length<=max&&(s.length>0||allowEmpty)&&!/[\u0000-\u001f\u007f]|(?:https?:\/\/|www\.)/i.test(s)&&!detectPii(s).length&&!/[^\s@]+@[^\s@]+\.[^\s@]+/.test(s)?s:null;
};
export const podcastMetadata=(title:unknown,description:unknown,max=80)=>{const t=label(title,max),d=label(description,500,true);return t===null||d===null?null:{title:t,description:d};};
const clearViewer=(viewer:string)=>`not exists(select 1 from blocks b where (b.blocker_id=${viewer} and b.blocked_id=u.id) or (b.blocked_id=${viewer} and b.blocker_id=u.id))
 and not exists(select 1 from mutes mu where mu.muter_id=${viewer} and mu.muted_id=u.id)
 and not exists(select 1 from muted_keywords mk where mk.user_id=${viewer} and position(lower(mk.phrase) in lower(s.title||' '||s.description||' '||e.title||' '||e.description))>0)`;
// All directory, detail, save, report, and ordinary byte paths share this exact predicate.
export const podcastVisible=(viewer:string)=>`s.listed and u.visibility='public' and u.age_band='adult' and not u.suspended and m.owner_id=u.id and m.podcast_audio and m.review_status='approved' and not m.safety_quarantined and not e.safety_reported and ${remotePodcastEnabled()?"true":"m.podcast_remote_object_id is null"} and ${clearViewer(viewer)}`;
const reviewable=(viewer:string)=>`s.listed and u.visibility='public' and u.age_band='adult' and not u.suspended and m.owner_id=u.id and m.owner_id<>${viewer} and m.podcast_audio and m.review_status='pending' and not m.safety_quarantined and not e.safety_reported and ${remotePodcastEnabled()?"true":"m.podcast_remote_object_id is null"} and ${clearViewer(viewer)}`;
const joins=`podcast_episodes e join podcast_shows s on s.id=e.show_id join users u on u.id=s.owner_id join media m on m.id=e.media_id`;
const info=`e.id,e.title,e.description,e.duration_ms as "durationMs",e.created_at as "createdAt",m.review_status as status,s.id as "showId",s.title as "showTitle",s.description as "showDescription",u.handle as creator`;
const fail=(status:number,error:string)=>({status,error});
const ok=(status=200,id?:string)=>({status,id});
// Opportunistic, bounded cleanup of expired direct playback grants (request
// records cascade). A paused feature or idle server remains fail closed.
export async function prunePodcastDirectGrants(q:SqlQuery=sql){
 await q("delete from podcast_direct_grants where expires_at<=now() and play_id in (select play_id from podcast_direct_grants where expires_at<=now() order by expires_at,play_id limit 8)");
 await prunePodcastDirectBudgets(q);
}
export async function podcastDirectory(viewer:string,showId:string|null){
 await prunePodcastDirectGrants().catch(()=>undefined);
 if(!podcastsEnabled())return {shows:[],episodes:[]};
 const shows=await sql(`select distinct s.id,s.title,s.description,u.handle as creator,exists(select 1 from podcast_saved_shows v where v.user_id=$1 and v.show_id=s.id) as saved from ${joins} where ${podcastVisible("$1")} and ($2::uuid is null or s.id=$2) order by s.title,s.id limit 20`,[viewer,showId]);
 const episodes=showId?await sql(`select ${info},(m.podcast_remote_object_id is not null and ${directPodcastEnabled()?"true":"false"}) as "directAvailable" from ${joins} where s.id=$2 and ${podcastVisible("$1")} order by e.created_at desc,e.id desc limit 12`,[viewer,showId]):[];
 return {shows,episodes};
}
export async function ownPodcasts(viewer:string){
 const shows=await sql(`select s.id,s.title,s.description,s.listed from podcast_shows s where s.owner_id=$1`,[viewer]);
 const episodes=await sql(`select e.id,e.show_id as "showId",case when e.safety_reported or m.safety_quarantined then 'Unavailable for safety review' else e.title end as title,case when e.safety_reported or m.safety_quarantined then '' else e.description end as description,
 case when e.safety_reported or m.safety_quarantined then null else e.duration_ms end as "durationMs",case when e.safety_reported or m.safety_quarantined then 'restricted' when e.media_id is null then coalesce(j.state,'draft') when m.podcast_remote_object_id is not null and not $2::boolean then 'unavailable' else m.review_status end as status from podcast_episodes e join podcast_shows s on s.id=e.show_id left join media m on m.id=e.media_id left join podcast_worker_jobs j on j.episode_id=e.id where s.owner_id=$1 order by e.created_at desc,e.id desc limit 12`,[viewer,remotePodcastEnabled()]);
 return {shows,episodes};
}
async function activeSession(q:SqlQuery,viewer:string,sessionId:string){const [row]=await q<{created_at:string;last_seen_at:string}>("select created_at,last_seen_at from sessions where id=$1 and user_id=$2 and revoked_at is null for share",[sessionId,viewer]);return Boolean(row&&!sessionExpired(row.created_at,row.last_seen_at));}
async function uploadOwner(query:SqlQuery,viewer:string){
 const [u]=await query<{handle:string;age_band:SessionUser["age_band"];visibility:SessionUser["visibility"];suspended:boolean}>("select handle,age_band,visibility,suspended from users where id=$1 for update",[viewer]);return u&&canUploadPodcasts(u);
}
export async function createPodcastShow(viewer:string,meta:{title:string;description:string}){
 return withTransaction(async q=>{await lockChildSafetyHoldGate(q);if(!await uploadOwner(q,viewer))return fail(403,"Podcast upload is not available to this account.");
  const [n]=await q<{count:number}>("select count(*)::int as count from podcast_shows");if(n.count>=L.shows)return fail(507,"The hosting pilot is full.");
  const [row]=await q<{id:string}>("insert into podcast_shows(owner_id,title,description) values($1,$2,$3) on conflict(owner_id) do nothing returning id",[viewer,meta.title,meta.description]);return row?ok(201,row.id):fail(409,"The pilot supports one show per creator.");});
}
export async function preparePodcast(viewer:string,showId:string,meta:{title:string;description:string}){
 return withTransaction(async q=>{await lockChildSafetyHoldGate(q);if(!await uploadOwner(q,viewer))return fail(403,"Podcast upload is not available to this account.");
  const [s]=await q("select id from podcast_shows where id=$1 and owner_id=$2 for update",[showId,viewer]);if(!s)return fail(404,"Show unavailable.");
  const [usage]=await q<{n:number;mine:number}>("select count(*)::int as n,count(*) filter(where show_id=$1)::int as mine from podcast_episodes",[showId]);
  if(usage.n>=L.globalEpisodes||usage.mine>=L.perShow)return fail(507,"Podcast episode capacity reached.");
  const [draft]=await q("select 1 from podcast_episodes where show_id=$1 and media_id is null",[showId]);if(draft)return fail(409,"Finish or delete your previous upload draft first.");
  const [e]=await q<{id:string}>("insert into podcast_episodes(show_id,title,description) values($1,$2,$3) returning id",[showId,meta.title,meta.description]);return ok(201,e.id);});
}
async function hasSpace(extra:number){
 try{const root=configuredDataDir();if(!root)return false;const [data,temp]=await Promise.all([statfs(root),statfs(tmpdir())]);return Number(data.bavail)*Number(data.bsize)>=L.minFreeBytes+4*extra&&Number(temp.bavail)*Number(temp.bsize)>=L.minFreeBytes+L.inputBytes+L.episodeBytes;}catch{return false;}
}
const processing=globalThis as typeof globalThis&{giverPodcastBusy?:boolean;giverVideoBusy?:boolean;giverCommunityGifDecoding?:boolean};
export async function receivePodcast(viewer:string,sessionId:string,id:string,request:Request){
 if(!podcastsEnabled())return fail(503,"Podcast hosting is paused.");
 if(remotePodcastSelected())return receiveRemotePodcast(viewer,sessionId,id,request);
 const valid=await withTransaction(async q=>{await lockChildSafetyHoldGate(q);if(!await uploadOwner(q,viewer)||!await activeSession(q,viewer,sessionId))return false;return (await q("select e.id from podcast_episodes e join podcast_shows s on s.id=e.show_id where e.id=$1 and s.owner_id=$2 and e.media_id is null and not e.safety_reported",[id,viewer])).length===1;});
 if(!valid)return fail(404,"Upload draft unavailable.");
 if(processing.giverPodcastBusy||processing.giverVideoBusy||processing.giverCommunityGifDecoding)return fail(503,"Another media upload is processing. Try again shortly.");
 processing.giverPodcastBusy=true;processing.giverVideoBusy=true;processing.giverCommunityGifDecoding=true;
 try{
  if(!(await podcastReadiness(configuredDataDir())).ready||!await hasSpace(L.episodeBytes))return fail(507,"Not enough hosting capacity to safely process an episode.");
  const media=await encodePodcast(request);
  return await withTransaction(async q=>{await lockChildSafetyHoldGate(q);if(!await uploadOwner(q,viewer)||!await activeSession(q,viewer,sessionId))return fail(403,"Podcast upload is not available to this account.");
   const [draft]=await q("select e.id from podcast_episodes e join podcast_shows s on s.id=e.show_id where e.id=$1 and s.owner_id=$2 and e.media_id is null and not e.safety_reported for update of e,s",[id,viewer]);if(!draft)return fail(404,"Upload draft unavailable.");
   const [usage]=await q<{bytes:string;n:number}>("select coalesce(sum(octet_length(bytes)),0)::text as bytes,count(*)::int as n from media where podcast_audio");
   if(usage.n>=L.globalEpisodes||Number(usage.bytes)+media.bytes.length>L.storageBytes||await lockedMediaStorageWouldExceed(q,media.bytes.length)||!await hasSpace(media.bytes.length))return fail(507,"Podcast hosting capacity reached.");
   const [m]=await q<{id:string}>("insert into media(owner_id,mime,bytes,width,height,metadata_stripped,review_status,podcast_audio) values($1,'audio/mpeg',$2,1,1,true,'pending',true) returning id",[viewer,media.bytes]);
   await q("update podcast_episodes set media_id=$2,duration_ms=$3 where id=$1",[id,m.id,media.durationMs]);return ok(201,id);
  });
 }catch(error){if(error instanceof PodcastInputError)return fail(error.status,error.message);return fail(500,"Could not save the audio episode. Try again later.");}
 finally{processing.giverPodcastBusy=false;processing.giverVideoBusy=false;processing.giverCommunityGifDecoding=false;}
}
export async function removePodcast(viewer:string,id:string,show:boolean){
 const result=await withTransaction(async q=>{await lockChildSafetyHoldGate(q);
  if(show){const [s]=await q("select id from podcast_shows where id=$1 and owner_id=$2 for update",[id,viewer]);if(!s)return fail(404,"Show unavailable.");
   if((await q("select 1 from podcast_episodes e left join media m on m.id=e.media_id where e.show_id=$1 and (e.safety_reported or m.safety_quarantined) limit 1",[id])).length)return fail(409,"A restricted review is pending. Contact support with any removal questions.");
   const remote=await q<{id:string}>(`select m.podcast_remote_object_id as id from podcast_episodes e join media m on m.id=e.media_id where e.show_id=$1 and m.podcast_remote_object_id is not null
    union select j.object_id as id from podcast_worker_jobs j join podcast_episodes e on e.id=j.episode_id where e.show_id=$1`,[id]);
   await q("delete from media where podcast_audio and not safety_quarantined and id in(select media_id from podcast_episodes where show_id=$1)",[id]);await q("delete from podcast_shows where id=$1",[id]);return {...ok(),remote};
  }
  const [e]=await q<{media_id:string|null;safety_reported:boolean;held:boolean|null;remote_object:string|null}>("select e.media_id,e.safety_reported,m.safety_quarantined as held,m.podcast_remote_object_id as remote_object from podcast_episodes e join podcast_shows s on s.id=e.show_id left join media m on m.id=e.media_id where e.id=$1 and s.owner_id=$2 for update of e,s",[id,viewer]);
  if(!e)return fail(404,"Episode unavailable.");if(e.safety_reported||e.held)return fail(409,"A restricted review is pending. Contact support with removal questions.");
  const remote=await q<{id:string}>("select object_id as id from podcast_worker_jobs where episode_id=$1",[id]);if(e.remote_object&&!remote.some(r=>r.id===e.remote_object))remote.push({id:e.remote_object});
  if(e.media_id)await q("delete from media where id=$1 and podcast_audio and not safety_quarantined",[e.media_id]);else await q("delete from podcast_episodes where id=$1",[id]);return {...ok(),remote};
 });
 if("error" in result)return fail(result.status,result.error??"Removal unavailable.");
 if(!result.remote?.length)return ok();
 const done=await Promise.all(result.remote.slice(0,4).map(r=>attemptRemotePurge(r.id).catch(()=>false)));
 return {...ok(),remoteMediaPurgePending:result.remote.length>done.length||done.some(v=>!v)};
}
export async function listPodcastShow(viewer:string,id:string,listed:boolean){
 return withTransaction(async q=>{await lockChildSafetyHoldGate(q);if(listed&&!await uploadOwner(q,viewer))return fail(403,"Podcast listing unavailable.");const r=await q("update podcast_shows set listed=$3 where id=$1 and owner_id=$2 returning id",[id,viewer,listed]);return r.length?ok():fail(404,"Show unavailable.");});
}
export async function savePodcast(viewer:string,id:string,saved:boolean){
 return withTransaction(async q=>{await lockChildSafetyHoldGate(q);if(!saved){await q("delete from podcast_saved_shows where user_id=$1 and show_id=$2",[viewer,id]);return ok();}
  if(!podcastsEnabled()||!(await q(`select 1 from ${joins} where s.id=$2 and ${podcastVisible("$1")} limit 1`,[viewer,id])).length)return fail(404,"Show unavailable.");
  await q("insert into podcast_saved_shows(user_id,show_id) values($1,$2) on conflict do nothing",[viewer,id]);return ok();});
}
export async function podcastReviewQueue(viewer:string){
 if(!podcastsEnabled())return [];
 return sql(`select ${info} from ${joins} where ${reviewable("$1")} order by e.created_at,e.id limit 12`,[viewer]);
}
export async function reviewPodcast(viewer:string,sessionId:string,id:string,approve:boolean){
 return withTransaction(async q=>{await lockChildSafetyHoldGate(q);if(!podcastsEnabled())return fail(503,"Podcast hosting is paused.");
  const [actor]=await q<{role:string;handle:string;age_band:string;suspended:boolean}>("select role,handle,age_band,suspended from users where id=$1 for share",[viewer]);if(!actor||actor.age_band!=="adult"||actor.suspended||!(actor.role==="moderator"||parseAdminHandles().includes(actor.handle.toLowerCase()))||!await activeSession(q,viewer,sessionId))return fail(403,"Moderator access required.");
  const [m]=await q<{id:string}>(`select m.id from ${joins} where e.id=$2 and ${reviewable("$1")} for update of m,e`,[viewer,id]);if(!m)return fail(404,"Pending episode unavailable. Another reviewer must review your own episode.");
  await q("update media set review_status=$2,reviewed_by=$3,reviewed_at=now(),review_note=$4 where id=$1",[m.id,approve?"approved":"rejected",viewer,approve?"Approved hosted spoken audio":"Audio review rejected"]);return ok();});
}
export async function reportPodcast(viewer:string,id:string,category:string,details:string,reviewer:boolean){
 return withTransaction(async q=>{await lockChildSafetyHoldGate(q);if(!podcastsEnabled())return fail(404,"Episode unavailable.");
  const [actor]=await q<{role:string;handle:string;age_band:string;suspended:boolean}>("select role,handle,age_band,suspended from users where id=$1",[viewer]);if(!actor||actor.age_band!=="adult"||actor.suspended)return fail(403,"Episode unavailable.");
  const mayReview=reviewer&&(actor.role==="moderator"||parseAdminHandles().includes(actor.handle.toLowerCase()));
  const [m]=await q<{id:string;owner_id:string}>(`select m.id,m.owner_id from ${joins} where e.id=$2 and m.owner_id<>$1 and (${podcastVisible("$1")} or ($3::boolean and ${reviewable("$1")})) for update of m,e`,[viewer,id,mayReview]);if(!m)return fail(404,"Episode unavailable.");
  const [r]=await q(`insert into reports(reporter_id,target_type,target_user_id,podcast_media_id,category,details) values($1,'podcast_episode',$2,$3,$4,$5) on conflict do nothing returning id`,[viewer,m.owner_id,m.id,category,category==='child_safety'?'':details]);if(!r)return fail(409,"Episode already reported.");
  if(category==="child_safety")await q("update podcast_episodes set safety_reported=true where media_id=$1",[m.id]);return ok(201);
 });
}
export const podcastAccountHash=(id:string)=>hashToken(`giver-podcast-budget-v1:${id}`);
// The existing hold gate serializes *all* ranges and writes. Reserve exact
// response bytes before delivery; disconnected clients/retries are charged
// conservatively so no cancellation or race can exceed the aggregate budget.
export async function reserveBytes(q:SqlQuery,viewer:string,bytes:number){
 const month=new Date().toISOString().slice(0,7),key=podcastAccountHash(viewer);
 await q("delete from podcast_bandwidth_month where month<>$1",[month]);
 await q("insert into podcast_bandwidth_month(month,bytes) values($1,0) on conflict do nothing",[month]);
 const [total]=await q<{bytes:string}>("select bytes::text as bytes from podcast_bandwidth_month where month=$1 for update",[month]);
 if(Number(total.bytes)+bytes>L.globalMonthlyBytes)return false;
 await q("insert into podcast_bandwidth_member(month,member_hash,bytes) values($1,$2,0) on conflict do nothing",[month,key]);
 const [own]=await q<{bytes:string}>("select bytes::text as bytes from podcast_bandwidth_member where month=$1 and member_hash=$2 for update",[month,key]);if(Number(own.bytes)+bytes>L.memberMonthlyBytes)return false;
 await q("update podcast_bandwidth_month set bytes=bytes+$2 where month=$1",[month,bytes]);await q("update podcast_bandwidth_member set bytes=bytes+$3 where month=$1 and member_hash=$2",[month,key,bytes]);return true;
}
type AudioMode="ordinary"|"review"|"report"|"own";
type RemoteAudio={objectId:string;mediaId:string;length:number;viewer:string;sessionId:string;episodeId:string;mode:AudioMode;reportId:string|null};
type AudioResult={status:number;length?:number;count?:number;start?:number;end?:number;bytes?:Buffer;remote?:RemoteAudio};
type AudioAsset={id:string;length:number;object_id:string|null};
export async function audioAsset(q:SqlQuery,viewer:string,sessionId:string,id:string,mode:AudioMode,reportId:string|null):Promise<{status:number;asset?:AudioAsset}>{
 if(!podcastsEnabled())return {status:404};
 const [actor]=await q<{role:string;handle:string;age_band:string;suspended:boolean}>("select role,handle,age_band,suspended from users where id=$1",[viewer]);
 if(!actor||actor.age_band!=="adult"||actor.suspended||!await activeSession(q,viewer,sessionId))return {status:403};
 const reviewer=actor.role==="moderator"||parseAdminHandles().includes(actor.handle.toLowerCase());
 if((mode==="review"||mode==="report")&&!reviewer)return {status:404};
 let predicate=podcastVisible("$1");
 if(mode==="review")predicate=reviewable("$1");
 if(mode==="own")predicate=`m.owner_id=$1 and s.owner_id=$1 and m.podcast_audio and not m.safety_quarantined and not e.safety_reported and m.review_status in ('pending','approved') and ${remotePodcastEnabled()?"true":"m.podcast_remote_object_id is null"}`;
 if(mode==="report")predicate+=` and m.owner_id<>$1 and exists(select 1 from reports r where r.id=$3 and r.podcast_media_id=m.id and r.category<>'child_safety' and r.status in ('open','reviewing'))`;
 const [asset]=await q<AudioAsset>(`select m.id,coalesce(m.podcast_remote_length,octet_length(m.bytes)) as length,m.podcast_remote_object_id as object_id from ${joins} where e.id=$2 and ${predicate} for share of m,e`,mode==="report"?[viewer,id,reportId]:[viewer,id]);
 return asset?{status:200,asset}:{status:404};
}
export async function podcastAudio(viewer:string,sessionId:string,id:string,rangeHeader:string|null,head:boolean,mode:AudioMode,reportId:string|null):Promise<AudioResult>{
 if(!podcastsEnabled())return {status:404};
 const result:AudioResult=await withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);const {status,asset}=await audioAsset(q,viewer,sessionId,id,mode,reportId);if(!asset)return {status};
  const length=Number(asset.length);if(!Number.isSafeInteger(length)||length<1||length>(asset.object_id?R.episodeBytes:L.episodeBytes))return {status:404};
  const remote=asset.object_id?{objectId:asset.object_id,mediaId:asset.id,length,viewer,sessionId,episodeId:id,mode,reportId}:undefined;
  if(head)return {status:200,length,count:length,remote};const range=mediaRange(rangeHeader,length);if(range==="invalid")return {status:416,length};
  const start=range?.start??0,end=range?.end??length-1,count=end-start+1;
  if(!await reserveBytes(q,viewer,count))return {status:429};
  if(remote)return {status:range?206:200,length,count,start,end,remote};
  const [stored]=await q<{bytes:Uint8Array}>("select substring(bytes from $2::int for $3::int) as bytes from media where id=$1 and podcast_audio and not safety_quarantined",[asset.id,start+1,count]);
  if(!stored||stored.bytes.byteLength!==count)return {status:404};return {status:range?206:200,length,count,start,end,bytes:Buffer.from(stored.bytes)};
 });
 if(head&&result.remote){try{await remoteAudioChunk(result.remote,null,null);return {...result,remote:undefined};}catch{return {status:404};}}
 return result;
}
async function remoteAudioChunk(remote:RemoteAudio,start:number|null,end:number|null,signal?:AbortSignal){
 const capability=randomBytes(32).toString("hex"),key=remoteCapabilityHash(capability),head=start===null&&end===null;
 if(!head&&(!Number.isInteger(start)||!Number.isInteger(end)||start!<0||end!>=remote.length||end!<start!||end!-start!+1>R.rangeBytes))throw new Error("Invalid range");
 const issued=await withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);const {asset}=await audioAsset(q,remote.viewer,remote.sessionId,remote.episodeId,remote.mode,remote.reportId);
  if(!remotePodcastEnabled()||asset?.id!==remote.mediaId||asset.object_id!==remote.objectId||Number(asset.length)!==remote.length)return false;
  await q("delete from podcast_worker_reads where expires_at<=now()");
  const [count]=await q<{n:number}>("select count(*)::int as n from podcast_worker_reads");if(count.n>=128)return false;
  await q("insert into podcast_worker_reads(capability_hash,object_id,episode_id,user_id,session_id,mode,report_id,range_start,range_end,head,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+interval '30 seconds')",[key,remote.objectId,remote.episodeId,remote.viewer,remote.sessionId,remote.mode,remote.reportId,start,end,head]);return true;
 });
 if(!issued)throw new Error("Recording unavailable");
 try{
  const bytes=head?(await headRemotePodcast(remote.objectId,capability,remote.length,signal),Buffer.alloc(0)):await readRemotePodcastRange(remote.objectId,capability,start!,end!,remote.length,signal);
  const current=await withTransaction(async q=>{
   await lockChildSafetyHoldGate(q);
   const [read]=await q<{checks:number}>("select checks from podcast_worker_reads where capability_hash=$1 and expires_at>now() for update",[key]);
   const {asset}=await audioAsset(q,remote.viewer,remote.sessionId,remote.episodeId,remote.mode,remote.reportId);
   return remotePodcastEnabled()&&read?.checks===2&&asset?.id===remote.mediaId&&asset.object_id===remote.objectId&&Number(asset.length)===remote.length;
  });
  if(!current||signal?.aborted)throw new Error("Recording unavailable");
  return bytes;
 }finally{await sql("delete from podcast_worker_reads where capability_hash=$1",[key]).catch(()=>undefined);}
}
export async function* streamRemotePodcast(result:AudioResult,signal?:AbortSignal){
 if(!result.remote||result.start===undefined||result.end===undefined)throw new Error("Recording unavailable");
 for(let start=result.start;start<=result.end;start+=R.rangeBytes){if(signal?.aborted)throw new Error("Recording unavailable");yield await remoteAudioChunk(result.remote,start,Math.min(result.end,start+R.rangeBytes-1),signal);}
}
type RemoteJob={object_id:string;episode_id:string;user_id:string;session_id:string|null;state:string;capability_hash:string;input_length:number;remote_length:number|null;remote_sha256:string|null;duration_ms:number|null};
const activeRemoteStates=["reserved","receiving","queued","processing","ready"];
const sameReceipt=(job:RemoteJob,receipt:RemoteReceipt)=>job.remote_length===receipt.length&&job.remote_sha256===receipt.sha256&&job.duration_ms===receipt.durationMs;
async function canContinueJob(q:SqlQuery,job:RemoteJob){
 if(!podcastsEnabled()||!remotePodcastEnabled()||!job.session_id||!await uploadOwner(q,job.user_id)||!await activeSession(q,job.user_id,job.session_id))return false;
 const [e]=await q("select e.id from podcast_episodes e join podcast_shows s on s.id=e.show_id where e.id=$1 and s.owner_id=$2 and e.media_id is null and not e.safety_reported and s.listed",[job.episode_id,job.user_id]);return Boolean(e);
}
async function receiveRemotePodcast(viewer:string,sessionId:string,id:string,request:Request){
 if(!remotePodcastEnabled())return fail(503,"Podcast media worker is unavailable.");
 const header=request.headers.get("content-length")??"",length=Number(header);
 if(!/^[1-9]\d*$/.test(header)||!Number.isSafeInteger(length)||length<1||length>R.inputBytes||!request.body)return fail(413,"Choose a compressed recording within the upload size limit.");
 const objectId=randomUUID(),capability=remoteJobCapability(objectId);
 const reservation=await withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);
  if(!await uploadOwner(q,viewer)||!await activeSession(q,viewer,sessionId))return fail(403,"Podcast upload is not available to this account.");
  const [e]=await q("select e.id from podcast_episodes e join podcast_shows s on s.id=e.show_id where e.id=$1 and s.owner_id=$2 and e.media_id is null and not e.safety_reported for update of e,s",[id,viewer]);if(!e)return fail(404,"Upload draft unavailable.");
  const [existing]=await q("select object_id from podcast_worker_jobs where episode_id=$1",[id]);if(existing)return fail(409,"A recording job already exists. Refresh or remove the previous draft.");
  const [n]=await q<{active:number;media:number;purges:number;bytes:string}>(`select (select count(*)::int from podcast_worker_jobs where state in ('reserved','receiving','queued','processing','ready')) as active,
  (select count(*)::int from media where podcast_audio) as media,(select count(*)::int from podcast_remote_purges where state='pending') as purges,(select coalesce(sum(podcast_remote_length),0)::text from media where podcast_audio) as bytes`);
  if(n.active>=2)return fail(503,"The media worker queue is full. Try again after the current recording.");
  if(n.media+n.active+n.purges>=R.globalEpisodes||Number(n.bytes)+(n.active+n.purges+1)*R.episodeBytes>R.storageBytes||await lockedMediaStorageWouldExceed(q,0))return fail(507,"Podcast hosting capacity reached.");
  await q("insert into podcast_worker_jobs(object_id,episode_id,user_id,session_id,state,capability_hash,input_length,expires_at) values($1,$2,$3,$4,'reserved',$5,$6,now()+interval '30 minutes')",[objectId,id,viewer,sessionId,remoteCapabilityHash(capability),length]);return ok(202,id);
 });
 if("error" in reservation)return reservation;
 try{await queueRemotePodcast(objectId,capability,request,length);return ok(202,id);}
 catch{
  await withTransaction(async q=>{await lockChildSafetyHoldGate(q);await q("update podcast_worker_jobs set state='failed',updated_at=now() where object_id=$1 and state in ('reserved','receiving','queued','processing','ready')",[objectId]);});
  await attemptRemotePurge(objectId).catch(()=>false);return fail(503,"The recording could not be queued. Remove the failed draft and try again.");
 }
}
export async function refreshRemotePodcasts(viewer:string,sessionId:string){
 if(!remotePodcastEnabled()||!podcastsEnabled())return ok();
 const jobs=await sql<RemoteJob>("select * from podcast_worker_jobs where user_id=$1 and state in ('reserved','receiving','queued','processing','ready') order by created_at limit 2",[viewer]);
 for(const job of jobs){
  const can=await withTransaction(async q=>{await lockChildSafetyHoldGate(q);const [row]=await q<RemoteJob>("select * from podcast_worker_jobs where object_id=$1 and expires_at>now() for update",[job.object_id]);return Boolean(row&&await activeSession(q,viewer,sessionId)&&await canContinueJob(q,row));});
  if(!can){await withTransaction(async q=>{await lockChildSafetyHoldGate(q);await q("update podcast_worker_jobs set state='failed',updated_at=now() where object_id=$1 and state in ('reserved','receiving','queued','processing','ready') and expires_at<=now()",[job.object_id]);});await attemptRemotePurge(job.object_id).catch(()=>false);continue;}
  let result:Awaited<ReturnType<typeof remotePodcastStatus>>;try{result=await remotePodcastStatus(job.object_id,remoteJobCapability(job.object_id));}catch{continue;}
  if(result.state==="failed"||result.state==="purge_pending"){await withTransaction(async q=>{await lockChildSafetyHoldGate(q);await q("update podcast_worker_jobs set state='failed',updated_at=now() where object_id=$1 and state in ('reserved','receiving','queued','processing','ready')",[job.object_id]);});await attemptRemotePurge(job.object_id).catch(()=>false);continue;}
  if(result.state!=="ready"||!("receipt" in result)||!result.receipt)continue;
  const receipt=result.receipt;
  await withTransaction(async q=>{
   await lockChildSafetyHoldGate(q);const [row]=await q<RemoteJob>("select * from podcast_worker_jobs where object_id=$1 and expires_at>now() and state='ready' for update",[job.object_id]);
   if(!row||!sameReceipt(row,receipt)||!await activeSession(q,viewer,sessionId)||!await canContinueJob(q,row))return;
   const [usage]=await q<{n:number;bytes:string}>("select count(*)::int as n,coalesce(sum(podcast_remote_length),0)::text as bytes from media where podcast_audio");
   if(usage.n>=R.globalEpisodes||Number(usage.bytes)+receipt.length>R.storageBytes||await lockedMediaStorageWouldExceed(q,0))return;
   const [m]=await q<{id:string}>("insert into media(owner_id,mime,bytes,width,height,metadata_stripped,review_status,podcast_audio,podcast_remote_object_id,podcast_remote_length,podcast_remote_sha256) values($1,'audio/mpeg',$2,1,1,true,'pending',true,$3,$4,$5) returning id",[row.user_id,Buffer.alloc(0),row.object_id,receipt.length,receipt.sha256]);
   await q("update podcast_episodes set media_id=$2,duration_ms=$3 where id=$1",[row.episode_id,m.id,receipt.durationMs]);
   await q("update podcast_worker_jobs set state='committed',updated_at=now() where object_id=$1",[row.object_id]);
  });
 }
 return ok();
}
export async function claimPodcastWorkerNonce(nonce:string){
 if(!/^[a-f0-9]{32}$/.test(nonce))return false;
 return withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);
  await q("delete from podcast_worker_nonces where expires_at<=now()");
  const [n]=await q<{n:number}>("select count(*)::int as n from podcast_worker_nonces");if(n.n>=2048)return false;
  return Boolean((await q("insert into podcast_worker_nonces(nonce,expires_at) values($1,now()+interval '60 seconds') on conflict do nothing returning nonce",[nonce])).length);
 });
}
export async function authorizePodcastWorker(scope:WorkerScope,nonce:string){
 if(!await claimPodcastWorkerNonce(nonce))return false;
 if(scope.op==="purge")return authorizeRemotePurge(scope.id,scope.capability);
 if(scope.op==="head"||scope.op==="range"){
  if(!remotePodcastEnabled())return false;
  return withTransaction(async q=>{
   await lockChildSafetyHoldGate(q);
   const [permit]=await q<{episode_id:string;user_id:string;session_id:string;mode:AudioMode;report_id:string|null;range_start:number|null;range_end:number|null;head:boolean;checks:number}>("select * from podcast_worker_reads where capability_hash=$1 and object_id=$2 and expires_at>now() for update",[remoteCapabilityHash(scope.capability),scope.id]);
   if(!permit||permit.checks>=2||permit.head!==(scope.op==="head")||(!permit.head&&scope.range!=="bytes="+permit.range_start+"-"+permit.range_end))return false;
   const {asset}=await audioAsset(q,permit.user_id,permit.session_id,permit.episode_id,permit.mode,permit.report_id);if(asset?.object_id!==scope.id)return false;
   await q("update podcast_worker_reads set checks=checks+1 where capability_hash=$1",[remoteCapabilityHash(scope.capability)]);return true;
  });
 }
 return withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);
  const [job]=await q<RemoteJob>("select * from podcast_worker_jobs where object_id=$1 and capability_hash=$2 for update",[scope.id,remoteCapabilityHash(scope.capability)]);if(!job)return false;
  if(scope.op==="cleanup-committed"){
   if(!["ready","committed"].includes(job.state)||!sameReceipt(job,{version:1,length:scope.length!,durationMs:scope.durationMs!,sha256:scope.sha256!}))return false;
   const [held]=await q("select 1 where exists(select 1 from podcast_episodes e where e.id=$1 and e.safety_reported) or exists(select 1 from media where podcast_remote_object_id=$2 and safety_quarantined)",[job.episode_id,job.object_id]);
   return !held;
  }
  if(scope.op==="recover-interrupted"){
   if(!["reserved","receiving","queued","processing","ready","failed","purge_pending"].includes(job.state))return false;
   const [held]=await q("select 1 where exists(select 1 from podcast_episodes where id=$1 and (media_id is not null or safety_reported)) or exists(select 1 from media where podcast_remote_object_id=$2)",[job.episode_id,job.object_id]);if(held)return false;
   if(!["failed","purge_pending"].includes(job.state))await q("update podcast_worker_jobs set state='failed',updated_at=now() where object_id=$1",[job.object_id]);return true;
  }
  const [freshJob]=await q("select 1 from podcast_worker_jobs where object_id=$1 and expires_at>now()",[job.object_id]);
  if(!freshJob||!activeRemoteStates.includes(job.state)||!await canContinueJob(q,job))return false;
  if(scope.op==="status")return true;
  if(scope.op==="commit"){
   const receipt={version:1 as const,length:scope.length!,durationMs:scope.durationMs!,sha256:scope.sha256!};
   if(job.state==="ready")return sameReceipt(job,receipt);
   if(job.state!=="processing")return false;
   await q("update podcast_worker_jobs set state='ready',remote_length=$2,remote_sha256=$3,duration_ms=$4,updated_at=now() where object_id=$1",[job.object_id,receipt.length,receipt.sha256,receipt.durationMs]);return true;
  }
  let next:string;
  if(scope.op==="upload"&&job.state==="reserved"&&scope.length===job.input_length)next="receiving";
  else if(scope.op==="upload-complete"&&job.state==="receiving"&&scope.length===job.input_length)next="queued";
  else if(scope.op==="process"&&job.state==="queued")next="processing";
  else return false;
  await q("update podcast_worker_jobs set state=$2,updated_at=now() where object_id=$1",[job.object_id,next]);return true;
 });
}
