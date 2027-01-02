import { recordModerationEvent } from "./moderation-notification-events";
import { sql,withTransaction,type SqlQuery } from "./db";
import { lockChildSafetyHoldGate } from "./child-safety-holds";
import { COMMUNITY_GIF_LIMITS as L,processCommunityGif,processCommunityMeme,type CommunityAssetKind } from "./community-gif-input";
import {lockedMediaStorageWouldExceed} from "./media-capacity";
import { detectPii } from "./pii";
import { publicAgeSql } from "./age-policy";

export const communityGifsEnabled=()=>process.env.GIVER_COMMUNITY_GIFS_ENABLED==="1";
export const validCommunityGif=(id:unknown):id is string=>typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
const label=(value:unknown,max:number,allowEmpty=false):string|null=>{
 if(typeof value!=="string")return null;
 const s=value.normalize("NFC").trim().replace(/ +/g," ");
 return ((allowEmpty&&s==="")||(/^[\p{L}\p{M} ]+$/u.test(s)&&[...s].length<=max&&detectPii(s).length===0))?s:null;
};
export function communityLabels(title:unknown,tags:unknown,listed:boolean){
 if(!listed)return {title:"",tags:[] as string[]};
 const t=label(title,45);
 if(!t||!Array.isArray(tags)||tags.length>5)return null;
 const parsed=tags.map(tag=>label(tag,20));
 if(parsed.some(x=>!x))return null;
 return {title:t,tags:[...new Set(parsed as string[])]};
}
export const communitySearchTerm=(q:unknown)=>label(q,45,true);
const keywordAllowed=(viewer:string,text:string)=>`not exists(select 1 from muted_keywords mk where mk.user_id=${viewer} and position(lower(mk.phrase) in lower(${text}))>0)`;
const assetKeywords=(viewer:string)=>`(not g.listed or ${keywordAllowed(viewer,"g.title||' '||array_to_string(g.tags,' ')")})`;
const unblocked=(viewer:string,owner:string)=>`not exists(select 1 from blocks b where (b.blocker_id=${viewer} and b.blocked_id=${owner}) or (b.blocker_id=${owner} and b.blocked_id=${viewer}))
 and not exists(select 1 from mutes mu where mu.muter_id=${viewer} and mu.muted_id=${owner})`;
const postReadable=(viewer:string)=>`not p.hidden and not p.removed and not p.safety_quarantined and not a.suspended and ${publicAgeSql("a")}
 and (a.visibility='public' or a.id=${viewer} or exists(select 1 from follows f where f.follower_id=${viewer} and f.followee_id=a.id and f.status='accepted'))
 and ${unblocked(viewer,"a.id")} and ${keywordAllowed(viewer,"p.body")}`;
export const pendingReviewable=`((g.listed and u.visibility='public') or exists(select 1 from posts cp where cp.community_gif_id=m.id and cp.author_id=m.owner_id and not cp.hidden and not cp.removed and not cp.safety_quarantined))`;
// Same eligibility for search, direct library bytes, and cross-member reuse.
export const libraryVisible=(viewer:string)=>`m.community_gif and not m.safety_quarantined and not g.safety_reported and g.listed and m.review_status='approved'
 and u.visibility='public' and not u.suspended and ${publicAgeSql("u")} and ${unblocked(viewer,"u.id")} and ${assetKeywords(viewer)}`;
export type CommunityGifView={id:string;title:string;tags:string[];uploadedBy:string|null;width:number;height:number;kind?:"meme"};
export async function searchCommunityGifs(viewer:string,term:string,handle:string|null,kind:CommunityAssetKind="gif"){
 const rows=await sql<CommunityGifView>(`select m.id,g.title,g.tags,case when g.credit then u.handle else null end as "uploadedBy",m.width,m.height
 from community_gifs g join media m on m.id=g.media_id join users u on u.id=m.owner_id
 where ${libraryVisible("$1")} and ($2='' or position(lower($2) in lower(g.title||' '||array_to_string(g.tags,' ')))>0)
 and ($3::text is null or (g.credit and u.handle=$3)) and g.kind=$4
 order by g.created_at desc,m.id desc limit 12`,[viewer,term,handle,kind]);
 return kind==="meme"?rows.map(row=>({...row,kind:"meme" as const})):rows;
}
export async function ownCommunityGifs(viewer:string,paused=false,kind:CommunityAssetKind="gif"){
 const rows=await sql(`select m.id,g.listed,case when $2 then false else g.credit end as credit,case when $2 then '' else g.title end as title,case when $2 then '{}'::text[] else g.tags end as tags,m.review_status as status,g.created_at as "createdAt",
 case when $2 then false else (m.review_status='pending' and not u.suspended and ${publicAgeSql("u")} and ${pendingReviewable}) end as "reviewQueued"
 from community_gifs g join media m on m.id=g.media_id join users u on u.id=m.owner_id where m.owner_id=$1 and m.community_gif and not m.safety_quarantined and not g.safety_reported and g.kind=$4
 order by g.created_at desc,m.id desc limit $3`,[viewer,paused,L.perMember,kind]);
 return kind==="meme"?rows.map(row=>({...row,kind:"meme" as const})):rows;
}
const uploadState=globalThis as unknown as {giverCommunityGifDecoding?:boolean};
export async function uploadCommunityGif(viewer:string,input:Buffer,opts:{listed:boolean;credit:boolean;title:string;tags:string[]},kind:CommunityAssetKind="gif"){
 if(uploadState.giverCommunityGifDecoding)return {status:429,error:"Another GIF is processing. Try again in a moment."};
 uploadState.giverCommunityGifDecoding=true;
 let processed:Awaited<ReturnType<typeof processCommunityGif|typeof processCommunityMeme>>;
 try{processed=await (kind==="meme"?processCommunityMeme(input):processCommunityGif(input));}finally{uploadState.giverCommunityGifDecoding=false;}
 if("error" in processed)return {status:400,error:processed.error};
 return withTransaction(async query=>{
   await lockChildSafetyHoldGate(query);
   const [u]=await query<{visibility:string;age_band:string;suspended:boolean}>("select visibility,age_band,suspended from users where id=$1 for update",[viewer]);
   if(!u||u.suspended||u.age_band!=="adult"||(opts.listed&&u.visibility!=="public"))return {status:403,error:"Only an eligible public account may contribute to the community library."};
   const [duplicate]=await query("select 1 from community_gifs g join media m on m.id=g.media_id where m.owner_id=$1 and g.sha256=$2",[viewer,processed.sha256]);
   if(duplicate)return {status:409,error:"You have already uploaded this GIF. Manage your uploads instead."};
   const [usage]=await query<{mine:number;total:number;bytes:string}>(`select count(*) filter(where community_gif and owner_id=$1)::int as mine,
    count(*) filter(where community_gif)::int as total,coalesce(sum(octet_length(bytes)) filter(where community_gif),0)::text as bytes from media`,[viewer]);
   if(usage.mine>=L.perMember)return {status:409,error:"Your GIF upload limit is reached. Remove an unused GIF first."};
   if(usage.total>=L.globalCount||Number(usage.bytes)+processed.bytes.length>L.globalBytes||await lockedMediaStorageWouldExceed(query,processed.bytes.length))return {status:507,error:"Community GIF storage is full. Try again later."};
   const [m]=await query<{id:string}>(`insert into media(owner_id,mime,bytes,width,height,metadata_stripped,review_status,community_gif,community_kind)
     values($1,'image/webp',$2,$3,$4,true,'pending',true,$5) returning id`,[viewer,processed.bytes,processed.width,processed.height,kind]);
   await query(`insert into community_gifs(media_id,listed,credit,title,tags,sha256,frames,duration_ms,kind)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[m.id,opts.listed,opts.listed&&opts.credit,opts.title,opts.tags,processed.sha256,processed.frames,processed.durationMs,kind]);
   if(opts.listed) await recordModerationEvent(query,viewer,kind,m.id,"review_needed");
   return {status:201,id:m.id,reviewStatus:"pending"};
 });
}
// Explicit owner opt-in can submit an already saved, pending private draft
// without copying or re-uploading bytes. Never auto-list or bypass review.
export async function submitCommunityGif(viewer:string,id:string,opts:{title:string;tags:string[];credit:boolean},kind:CommunityAssetKind="gif"){
 return withTransaction(async query=>{
   await lockChildSafetyHoldGate(query);
   const [u]=await query<{visibility:string;age_band:string;suspended:boolean}>("select visibility,age_band,suspended from users where id=$1 for update",[viewer]);
   if(!u||u.suspended||u.age_band!=="adult"||u.visibility!=="public")return {status:403,error:"Only an eligible public account may contribute to the community library."};
   const [m]=await query("select m.id from media m join community_gifs g on g.media_id=m.id where m.id=$1 and m.owner_id=$2 and m.community_gif and not m.safety_quarantined and not g.safety_reported and m.review_status='pending' and not g.listed and g.kind=$3 for update of m,g",[id,viewer,kind]);
   if(!m)return {status:404,error:"Private pending asset unavailable."};
   await query("update community_gifs set listed=true,credit=$2,title=$3,tags=$4 where media_id=$1",[id,opts.credit,opts.title,opts.tags]);
   await recordModerationEvent(query,viewer,kind,id,"review_needed");
   return {status:200};
 });
}
// Unlisting removes other-member reuse and retains an author's own posts.
// Removing the asset clears every reference by FK; no duplicate file exists.
export async function removeCommunityGif(viewer:string,id:string,unlist:boolean,kind:CommunityAssetKind="gif"){
 return withTransaction(async query=>{
   await lockChildSafetyHoldGate(query);
   const [m]=await query("select m.id from media m join community_gifs g on g.media_id=m.id where m.id=$1 and m.owner_id=$2 and m.community_gif and not m.safety_quarantined and (not g.safety_reported or $3=false) and g.kind=$4 for update of m,g",[id,viewer,unlist,kind]);
   if(!m)return {status:404,error:"GIF unavailable."};
   if(unlist){
     await query("update community_gifs set listed=false,credit=false,title='',tags='{}' where media_id=$1",[id]);
     await query("update posts set community_gif_id=null where community_gif_id=$1 and author_id is distinct from $2 and not safety_quarantined",[id,viewer]);
     const [own]=await query("select 1 from posts where community_gif_id=$1 and author_id=$2 and not removed and not hidden and not safety_quarantined limit 1",[id,viewer]);
     if(own)return {status:200};
   }
   await query("delete from media where id=$1 and community_gif and not safety_quarantined",[id]);
   return {status:200};
 });
}
export async function readCommunityGifBytes(viewer:string,id:string,head:boolean,review:boolean,postId:string|null,reportId:string|null,kind:CommunityAssetKind="gif",browse=false){
 return withTransaction(async query=>{
   await lockChildSafetyHoldGate(query);
   // Review NEVER opens a GIF under child safety referral, hold or quarantine.
   const [m]=await query<{id:string;length:number;bytes:Uint8Array|null}>(`select m.id,octet_length(m.bytes) as length,case when $3 then null else m.bytes end as bytes
    from community_gifs g join media m on m.id=g.media_id join users u on u.id=m.owner_id
    where m.id=$2 and g.kind=$7 and m.community_gif and not m.safety_quarantined and not g.safety_reported and not u.suspended and ${publicAgeSql("u")}
    and ((not $8) or (${libraryVisible("$1")}))
    and (
      ($4 and $6::uuid is null and m.review_status='pending' and m.owner_id<>$1 and ${pendingReviewable})
      or ($4 and $6::uuid is not null and m.owner_id<>$1 and (${libraryVisible("$1")}) and exists(select 1 from reports r where r.id=$6 and r.community_gif_media_id=m.id and r.category<>'child_safety' and r.status in ('open','reviewing')))
      or (not $4 and $5::uuid is null and ((m.owner_id=$1 and m.review_status in ('pending','approved')) or (${libraryVisible("$1")})))
      or (not $4 and $5::uuid is not null and ${unblocked("$1","u.id")} and ${assetKeywords("$1")} and exists (
       select 1 from posts p join users a on a.id=p.author_id where p.id=$5 and p.community_gif_id=m.id and ${postReadable("$1")}
        and ((p.author_id=m.owner_id and (m.review_status='approved' or (m.review_status='pending' and m.owner_id=$1))) or (${libraryVisible("$1")}))
      ))
    ) for share of m,g,u`,[viewer,id,head,review,postId,reportId,kind,browse]);
   return m??null;
 });
}
export async function communityReviewQueue(reviewer:string,kind:CommunityAssetKind="gif"){
 const rows=await sql(`select m.id,g.listed,g.title,g.tags,u.handle,m.created_at as "createdAt",g.duration_ms as "durationMs" from community_gifs g join media m on m.id=g.media_id join users u on u.id=m.owner_id
 where m.community_gif and g.kind=$2 and not m.safety_quarantined and not g.safety_reported and m.review_status='pending' and not u.suspended and ${publicAgeSql("u")} and m.owner_id<>$1 and ${pendingReviewable}
 order by m.created_at,m.id limit 20`,[reviewer,kind]);
 return kind==="meme"?rows.map(row=>({...row,kind:"meme" as const})):rows;
}
export async function reviewCommunityGif(reviewer:string,id:string,approve:boolean,note:string,kind:CommunityAssetKind="gif"){
 return withTransaction(async query=>{
   await lockChildSafetyHoldGate(query);
   const [m]=await query<{owner_id:string}>(`select m.owner_id from media m join community_gifs g on g.media_id=m.id join users u on u.id=m.owner_id
    where not u.suspended and ${publicAgeSql("u")} and m.id=$1 and g.kind=$2 and m.community_gif and not m.safety_quarantined and not g.safety_reported and m.review_status='pending' and ${pendingReviewable} for update of m,g`,[id,kind]);
   if(!m||m.owner_id===reviewer)return {status:404,error:"GIF unavailable; another moderator must review this upload."};
   if(!approve){
     await query("update community_gifs set listed=false,credit=false,title='',tags='{}' where media_id=$1",[id]);
     await query("update media set review_status='rejected',reviewed_by=$2,reviewed_at=now(),review_note=$3 where id=$1",[id,reviewer,note]);
   }else {
     await query("update media set review_status='approved',reviewed_by=$2,reviewed_at=now(),review_note=$3 where id=$1",[id,reviewer,note||null]);
     await recordModerationEvent(query,m.owner_id,kind,id,"approval");
   }
   return {status:200};
 });
}

export async function reportCommunityGif(viewer:string,id:string,category:string,postId:string|null,staff:boolean,kind:CommunityAssetKind="gif"){
 return withTransaction(async query=>{
   await lockChildSafetyHoldGate(query);
   const [m]=await query<{owner_id:string;context_post_id:string|null}>(`select m.owner_id,(select p.id from posts p join users a on a.id=p.author_id where p.id=$5 and p.community_gif_id=m.id and ${postReadable("$1")} and ${assetKeywords("$1")}) as context_post_id from media m join community_gifs g on g.media_id=m.id join users u on u.id=m.owner_id
    where m.id=$2 and g.kind=$6 and m.community_gif and not m.safety_quarantined and not g.safety_reported and not u.suspended and ${publicAgeSql("u")}
    and ((${libraryVisible("$1")}) or ($3='child_safety' and (m.owner_id=$1 or ($4 and m.review_status='pending' and ${pendingReviewable})))
      or (m.review_status='approved' and ${unblocked("$1","u.id")} and exists(
       select 1 from posts p join users a on a.id=p.author_id where p.id=$5 and p.community_gif_id=m.id and p.author_id=m.owner_id
       and ${postReadable("$1")} and ${assetKeywords("$1")}
      ))) for update of m,g`,[viewer,id,category,staff,postId,kind]);
   if(!m||(m.owner_id===viewer&&category!=="child_safety"))return {status:404,error:"GIF unavailable."};
   const [inserted]=await query(`insert into reports(reporter_id,target_type,target_user_id,community_gif_media_id,community_gif_post_id,category,details)
    values($1,'community_gif',$2,$3,$4,$5,'') on conflict do nothing returning id`,[viewer,m.owner_id,id,m.context_post_id,category]);
   if(!inserted)return {status:409,error:"GIF already reported."};
   if(category==="child_safety")await query("update community_gifs set safety_reported=true,listed=false,credit=false,title='',tags='{}' where media_id=$1",[id]);
   return {status:201};
 });
}

// Post reference never transfers ownership. Own private/pending uploads can be
// attached by their owner; only approved, explicitly listed public assets can
// be reused by another account. Called inside publication safety transaction.
export async function canAttachCommunityGif(query:SqlQuery,viewer:string,id:string,kind:CommunityAssetKind="gif"){
 const [row]=await query(`select m.id from community_gifs g join media m on m.id=g.media_id join users u on u.id=m.owner_id
 where m.id=$2 and g.kind=$3 and m.community_gif and not m.safety_quarantined and not g.safety_reported and not u.suspended and ${publicAgeSql("u")}
 and ((m.owner_id=$1 and m.review_status in ('pending','approved')) or (${libraryVisible("$1")})) for share of m,g,u`,[viewer,id,kind]);
 return Boolean(row);
}
export type PostCommunityGif=CommunityGifView&{status:"pending"|"approved"};
export async function postCommunityGif(viewer:string,id:string,postId:string):Promise<(PostCommunityGif & {assetKind:CommunityAssetKind})|null>{
 if(!communityGifsEnabled())return null;
 return (await sql<PostCommunityGif & {assetKind:CommunityAssetKind}>(`select m.id,g.kind as "assetKind",case when g.listed then g.title when g.kind='meme' then 'Meme' else 'GIF' end as title,
 case when g.listed then g.tags else '{}'::text[] end as tags,
 case when g.listed and g.credit and u.visibility='public' then u.handle else null end as "uploadedBy",
 m.width,m.height,m.review_status as status
 from community_gifs g join media m on m.id=g.media_id join users u on u.id=m.owner_id join posts p on p.community_gif_id=m.id join users a on a.id=p.author_id
 where m.id=$2 and p.id=$3 and ${postReadable("$1")} and m.community_gif and not m.safety_quarantined and not g.safety_reported and not u.suspended and ${publicAgeSql("u")}
 and ${unblocked("$1","u.id")} and ${assetKeywords("$1")}
 and (
   (m.owner_id=p.author_id and m.review_status='approved')
   or (m.owner_id=p.author_id and a.id=$1 and m.review_status='pending')
   or (${libraryVisible("$1")})
 )`,[viewer,id,postId]))[0]??null;
}

export const communityMediaActivitySql=(viewer:string)=>communityGifsEnabled()?`exists(select 1 from community_gifs g join media m on m.id=g.media_id join users u on u.id=m.owner_id
 where g.media_id=p.community_gif_id and m.community_gif and not m.safety_quarantined and not g.safety_reported and not u.suspended and ${publicAgeSql("u")}
 and ${unblocked(viewer,"u.id")} and ${assetKeywords(viewer)} and ${keywordAllowed(viewer,"p.body")} and ((m.owner_id=p.author_id and m.review_status='approved') or (m.owner_id=p.author_id and p.author_id=${viewer} and m.review_status='pending') or (${libraryVisible(viewer)})))`:"false";

// An owner's first valid attachment can itself queue a private draft for review.
export async function recordAttachedCommunityReview(query: SqlQuery, viewer: string, id: string, kind: CommunityAssetKind) {
 const [pending] = await query(`select 1 from media m join community_gifs g on g.media_id=m.id join users u on u.id=m.owner_id
   where m.id=$1 and m.owner_id=$2 and g.kind=$3 and m.community_gif and not m.safety_quarantined
     and not g.safety_reported and m.review_status='pending' and not u.suspended and ${publicAgeSql("u")} and ${pendingReviewable}`,[id,viewer,kind]);
 if(pending) await recordModerationEvent(query,viewer,kind,id,"review_needed");
}
