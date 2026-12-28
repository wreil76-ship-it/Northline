import { statfs } from "node:fs/promises";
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
import { PODCAST_LIMITS as L, encodePodcast, PodcastInputError, podcastReadiness } from "./podcast-input";

export const podcastsEnabled=()=>process.env.GIVER_PODCASTS_ENABLED==="1";
export const validPodcastRef=(id:unknown):id is string=>typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
const uploadHandles=()=>parseAdminHandles(process.env.GIVER_PODCAST_UPLOAD_HANDLES??"").filter(h=>parseAdminHandles().includes(h));
export const canUploadPodcasts=(user:Pick<SessionUser,"handle"|"visibility"|"age_band"|"suspended">)=>podcastsEnabled()&&user.age_band==="adult"&&!user.suspended&&user.visibility==="public"&&uploadHandles().includes(user.handle.toLowerCase());
const label=(v:unknown,max:number,allowEmpty=false)=>{
 if(typeof v!=="string")return null;const s=v.normalize("NFC").trim();
 return s.length<=max&&(s.length>0||allowEmpty)&&!/[\u0000-\u001f\u007f]|(?:https?:\/\/|www\.)/i.test(s)&&!detectPii(s).length&&!/[^\s@]+@[^\s@]+\.[^\s@]+/.test(s)?s:null;
};
export const podcastMetadata=(title:unknown,description:unknown,max=80)=>{const t=label(title,max),d=label(description,500,true);return t===null||d===null?null:{title:t,description:d};};
const clearViewer=(viewer:string)=>`not exists(select 1 from blocks b where (b.blocker_id=${viewer} and b.blocked_id=u.id) or (b.blocked_id=${viewer} and b.blocker_id=u.id))
 and not exists(select 1 from mutes mu where mu.muter_id=${viewer} and mu.muted_id=u.id)
 and not exists(select 1 from muted_keywords mk where mk.user_id=${viewer} and position(lower(mk.phrase) in lower(s.title||' '||s.description||' '||e.title||' '||e.description))>0)`;
// All directory, detail, save, report, and ordinary byte paths share this exact predicate.
export const podcastVisible=(viewer:string)=>`s.listed and u.visibility='public' and u.age_band='adult' and not u.suspended and m.owner_id=u.id and m.podcast_audio and m.review_status='approved' and not m.safety_quarantined and not e.safety_reported and ${clearViewer(viewer)}`;
const reviewable=(viewer:string)=>`s.listed and u.visibility='public' and u.age_band='adult' and not u.suspended and m.owner_id=u.id and m.owner_id<>${viewer} and m.podcast_audio and m.review_status='pending' and not m.safety_quarantined and not e.safety_reported and ${clearViewer(viewer)}`;
const joins=`podcast_episodes e join podcast_shows s on s.id=e.show_id join users u on u.id=s.owner_id join media m on m.id=e.media_id`;
const info=`e.id,e.title,e.description,e.duration_ms as "durationMs",e.created_at as "createdAt",m.review_status as status,s.id as "showId",s.title as "showTitle",s.description as "showDescription",u.handle as creator`;
const fail=(status:number,error:string)=>({status,error});
const ok=(status=200,id?:string)=>({status,id});
export async function podcastDirectory(viewer:string,showId:string|null){
 if(!podcastsEnabled())return {shows:[],episodes:[]};
 const shows=await sql(`select distinct s.id,s.title,s.description,u.handle as creator,exists(select 1 from podcast_saved_shows v where v.user_id=$1 and v.show_id=s.id) as saved from ${joins} where ${podcastVisible("$1")} and ($2::uuid is null or s.id=$2) order by s.title,s.id limit 20`,[viewer,showId]);
 const episodes=showId?await sql(`select ${info} from ${joins} where s.id=$2 and ${podcastVisible("$1")} order by e.created_at desc,e.id desc limit 12`,[viewer,showId]):[];
 return {shows,episodes};
}
export async function ownPodcasts(viewer:string){
 const shows=await sql(`select s.id,s.title,s.description,s.listed from podcast_shows s where s.owner_id=$1`,[viewer]);
 const episodes=await sql(`select e.id,e.show_id as "showId",case when e.safety_reported or m.safety_quarantined then 'Unavailable for safety review' else e.title end as title,case when e.safety_reported or m.safety_quarantined then '' else e.description end as description,
 case when e.safety_reported or m.safety_quarantined then null else e.duration_ms end as "durationMs",case when e.safety_reported or m.safety_quarantined then 'restricted' when e.media_id is null then 'draft' else m.review_status end as status from podcast_episodes e join podcast_shows s on s.id=e.show_id left join media m on m.id=e.media_id where s.owner_id=$1 order by e.created_at desc,e.id desc limit 12`,[viewer]);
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
 return withTransaction(async q=>{await lockChildSafetyHoldGate(q);
  if(show){const [s]=await q("select id from podcast_shows where id=$1 and owner_id=$2 for update",[id,viewer]);if(!s)return fail(404,"Show unavailable.");
   if((await q("select 1 from podcast_episodes e left join media m on m.id=e.media_id where e.show_id=$1 and (e.safety_reported or m.safety_quarantined) limit 1",[id])).length)return fail(409,"A restricted review is pending. Contact support with any removal questions.");
   await q("delete from media where podcast_audio and not safety_quarantined and id in(select media_id from podcast_episodes where show_id=$1)",[id]);await q("delete from podcast_shows where id=$1",[id]);return ok();
  }
  const [e]=await q<{media_id:string|null;safety_reported:boolean;held:boolean|null}>("select e.media_id,e.safety_reported,m.safety_quarantined as held from podcast_episodes e join podcast_shows s on s.id=e.show_id left join media m on m.id=e.media_id where e.id=$1 and s.owner_id=$2 for update of e,s",[id,viewer]);
  if(!e)return fail(404,"Episode unavailable.");if(e.safety_reported||e.held)return fail(409,"A restricted review is pending. Contact support with removal questions.");
  if(e.media_id)await q("delete from media where id=$1 and podcast_audio and not safety_quarantined",[e.media_id]);else await q("delete from podcast_episodes where id=$1",[id]);return ok();
 });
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
async function reserveBytes(q:SqlQuery,viewer:string,bytes:number){
 const month=new Date().toISOString().slice(0,7),key=podcastAccountHash(viewer);
 await q("delete from podcast_bandwidth_month where month<>$1",[month]);
 await q("insert into podcast_bandwidth_month(month,bytes) values($1,0) on conflict do nothing",[month]);
 const [total]=await q<{bytes:string}>("select bytes::text as bytes from podcast_bandwidth_month where month=$1 for update",[month]);
 if(Number(total.bytes)+bytes>L.globalMonthlyBytes)return false;
 await q("insert into podcast_bandwidth_member(month,member_hash,bytes) values($1,$2,0) on conflict do nothing",[month,key]);
 const [own]=await q<{bytes:string}>("select bytes::text as bytes from podcast_bandwidth_member where month=$1 and member_hash=$2 for update",[month,key]);if(Number(own.bytes)+bytes>L.memberMonthlyBytes)return false;
 await q("update podcast_bandwidth_month set bytes=bytes+$2 where month=$1",[month,bytes]);await q("update podcast_bandwidth_member set bytes=bytes+$3 where month=$1 and member_hash=$2",[month,key,bytes]);return true;
}
type AudioResult={status:number;length?:number;count?:number;start?:number;end?:number;bytes?:Buffer};
export async function podcastAudio(viewer:string,sessionId:string,id:string,rangeHeader:string|null,head:boolean,mode:"ordinary"|"review"|"report"|"own",reportId:string|null):Promise<AudioResult>{
 if(!podcastsEnabled())return {status:404};
 return withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);
  const [actor]=await q<{role:string;handle:string;age_band:string;suspended:boolean}>("select role,handle,age_band,suspended from users where id=$1",[viewer]);if(!actor||actor.age_band!=="adult"||actor.suspended||!await activeSession(q,viewer,sessionId))return {status:403};
  const reviewer=actor.role==="moderator"||parseAdminHandles().includes(actor.handle.toLowerCase());
  if((mode==="review"||mode==="report")&&!reviewer)return {status:404};
  let predicate=podcastVisible("$1");
  if(mode==="review")predicate=reviewable("$1");
  if(mode==="own")predicate=`m.owner_id=$1 and s.owner_id=$1 and m.podcast_audio and not m.safety_quarantined and not e.safety_reported and m.review_status in ('pending','approved')`;
  if(mode==="report")predicate+=` and m.owner_id<>$1 and exists(select 1 from reports r where r.id=$3 and r.podcast_media_id=m.id and r.category<>'child_safety' and r.status in ('open','reviewing'))`;
  const [asset]=await q<{id:string;length:number}>(`select m.id,octet_length(m.bytes) as length from ${joins} where e.id=$2 and ${predicate} for share of m,e`,mode==="report"?[viewer,id,reportId]:[viewer,id]);if(!asset)return {status:404};
  const length=Number(asset.length);if(!Number.isSafeInteger(length)||length<1||length>L.episodeBytes)return {status:404};
  if(head)return {status:200,length,count:length};const range=mediaRange(rangeHeader,length);if(range==="invalid")return {status:416,length};
  const start=range?.start??0,end=range?.end??length-1,count=end-start+1;
  if(!await reserveBytes(q,viewer,count))return {status:429};
  const [stored]=await q<{bytes:Uint8Array}>("select substring(bytes from $2::int for $3::int) as bytes from media where id=$1 and podcast_audio and not safety_quarantined",[asset.id,start+1,count]);
  if(!stored||stored.bytes.byteLength!==count)return {status:404};return {status:range?206:200,length,count,start,end,bytes:Buffer.from(stored.bytes)};
 });
}
