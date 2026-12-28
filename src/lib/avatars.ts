import { withTransaction } from "./db";
import { lockChildSafetyHoldGate } from "./child-safety-holds";
import { mediaReviewEnabled } from "./media-review";
import { lockedMediaStorageWouldExceed } from "./media-capacity";
import { deleteUpload,saveUpload } from "./uploads";

type SaveResult={id:string|null;full:boolean};
async function removableAvatar(query:import("./db").SqlQuery,id:string|null,owner:string){
 if(!id)return null;
 const [row]=await query<{id:string;bytes:number}>(`select m.id,octet_length(m.bytes) as bytes from media m where m.id=$1 and m.owner_id=$2 and not m.safety_quarantined and not m.community_gif and not m.podcast_audio
 and not exists(select 1 from posts where media_id=m.id) and not exists(select 1 from post_photos where media_id=m.id) for update of m`,[id,owner]);
 return row??null;
}
export async function removeStoredMedia(id: string | null | undefined): Promise<void> {
 if(!id)return;
 const removed=await withTransaction(async query=>{
   await lockChildSafetyHoldGate(query);
   const [row]=await query("select id from media where id=$1 and not safety_quarantined and not community_gif and not podcast_audio for update",[id]);
   if(!row)return false;
   const [attached]=await query("select 1 from posts where media_id=$1 union all select 1 from post_photos where media_id=$1 union all select 1 from users where avatar_id=$1 limit 1",[id]);
   if(attached)return false;
   return (await query("delete from media where id=$1 and not safety_quarantined returning id",[id])).length===1;
 });
 if(removed)await deleteUpload(id);
}
export async function clearAvatar(ownerId:string){
 const old=await withTransaction(async query=>{
   await lockChildSafetyHoldGate(query);
   const [owner]=await query<{avatar_id:string|null}>("select avatar_id from users where id=$1 for update",[ownerId]);
   if(!owner)return null;
   const previous=await removableAvatar(query,owner.avatar_id,ownerId);
   await query("update users set avatar_id=null where id=$1",[ownerId]);
   if(previous)await query("delete from media where id=$1 and not safety_quarantined",[previous.id]);
   return previous?.id??null;
 });
 if(old)await deleteUpload(old);
}
export async function saveProcessedMedia(opts:{ownerId:string;bytes:Buffer;width:number;height:number;avatar?:boolean}):Promise<SaveResult>{
 let stagedId:string|null=null;
 try{
   const result=await withTransaction(async query=>{
     await lockChildSafetyHoldGate(query);
     const [owner]=await query<{avatar_id:string|null;suspended:boolean}>("select avatar_id,suspended from users where id=$1 for update",[opts.ownerId]);
     if(!owner||owner.suspended)return {id:null,full:false,previous:null};
     const previous=opts.avatar?await removableAvatar(query,owner.avatar_id,opts.ownerId):null;
     if(await lockedMediaStorageWouldExceed(query,opts.bytes.length,previous?{bytes:previous.bytes}:undefined))return {id:null,full:true,previous:null};
     const [saved]=await query<{id:string}>(`insert into media(owner_id,mime,bytes,width,height,metadata_stripped,review_status)
       values($1,'image/webp',$2,$3,$4,true,$5) returning id`,[opts.ownerId,opts.bytes,opts.width,opts.height,mediaReviewEnabled()?"pending":"unreviewed"]);
     if(!saved)return {id:null,full:false,previous:null};
     stagedId=saved.id;
     // Keep existing local duplicate for compatibility; write while admission
     // and deletion are serialized so account deletion cannot leave orphan bytes.
     await saveUpload(saved.id,opts.bytes);
     if(opts.avatar){
       await query("update users set avatar_id=$2 where id=$1",[opts.ownerId,saved.id]);
       if(previous)await query("delete from media where id=$1 and not safety_quarantined",[previous.id]);
     }
     return {id:saved.id,full:false,previous:previous?.id??null};
   });
   if(result.previous)await deleteUpload(result.previous);
   return {id:result.id,full:result.full};
 }catch{
   // The transaction rolled back; clean a staged file only if no live DB row.
   if(stagedId)await deleteUpload(stagedId);
   return {id:null,full:false};
 }
}
