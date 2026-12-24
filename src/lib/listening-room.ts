import {createHash} from "node:crypto";
import {sql,sqlOne,withTransaction,type SqlQuery} from "./db";
import type {SessionUser} from "./auth";
import {publicAgeSql} from "./age-policy";
import {isAdminUser} from "./admin";
import {detectPii} from "./pii";
import {publicationSafetyProblem} from "./publication-safety";
import {extractMentions,cleanText} from "./text";
import {getPost,getThread} from "./social";
import {getCabin} from "./cabins";
import {MAX_POSTS} from "./limits";
export const listeningEnabled=()=>process.env.GIVER_LISTENING_ROOM_ENABLED==="1";
export const LISTENING_SEATS=12;
const BYTE_CAP=48*1024*1024, MONTHLY_BYTES=1024*1024*1024;
export const trackIdValid=(id:unknown):id is string=>typeof id==="string"&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
export class RoomError extends Error{constructor(message:string,public readonly status=400){super(message)}}
export const isRoomStaff=async(user:SessionUser)=>user.role==="moderator"||await isAdminUser(user);
type Meta={title:string;artist:string;note:string;nameKey:string};
type Stored={id:string;owner_id:string;title:string;artist:string;note:string;review_status:string;duration_ms:number;starts_at:string|null;ends_at:string|null;post_id:string|null;handle:string};
function field(request:Request,key:string,max:number){
 let decoded="";try{decoded=decodeURIComponent(request.headers.get(key)??"")}catch{return ""}
 if(decoded.length>max)return "";return cleanText(decoded,max);
}
export function metadata(request:Request):Meta{
 if(request.headers.get("x-giver-music-rights")!=="1")throw new RoomError("Confirm that you control the recording and composition rights or have written permission to stream both.");
 const title=field(request,"x-giver-song-title",100),artist=field(request,"x-giver-song-artist",100),note=field(request,"x-giver-song-note",400);
 const body=title+" by "+artist+"\n"+note;
 if(!title||!artist||!/[\p{L}\p{N}]/u.test(title)||!/[\p{L}\p{N}]/u.test(artist)||publicationSafetyProblem(body)||detectPii(body).length||extractMentions(body).length||/https?:\/\//i.test(body))throw new RoomError("Enter a safe title and artist name without private information, mentions or links.");
 const normalized=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
 return{title,artist,note,nameKey:normalized(artist)+"|"+normalized(title)};
}
async function lock(query:SqlQuery){await query("select id from listening_lock where id=1 for update")}
async function clean(query:SqlQuery){
 await query("update listening_tracks set review_status='withdrawn',bytes=null where review_status='pending' and created_at<now()-interval '7 days'");
 await query("update listening_tracks set bytes=null where bytes is not null and (review_status in ('rejected','withdrawn') or ends_at<now()-interval '15 minutes')");
 await query("delete from listening_seats where expires_at<=now()");
}
async function admit(query:SqlQuery,ownerId:string){
 const [member]=await query("select 1 from users u join cabin_members cm on cm.user_id=u.id and cm.cabin_id='music' where u.id=$1 and not u.suspended and u.visibility='public' and "+publicAgeSql("u"),[ownerId]);
 if(!member)throw new RoomError("Join the Music Cabin with a public eligible artist profile first.",403);
}
export async function saveListeningTrack(user:SessionUser,meta:Meta,encoded:{bytes:Buffer;durationMs:number}){
 const digest=createHash("sha256").update(encoded.bytes).digest("hex");
 return withTransaction(async query=>{
  await lock(query);await clean(query);await admit(query,user.id);
  if((await query("select 1 from listening_tracks where owner_id=$1 and (review_status='pending' or (review_status='approved' and ends_at>now())) limit 1",[user.id])).length)throw new RoomError("You already have a track waiting or playing.",409);
  if((await query("select 1 from listening_tracks where (digest=$1 or name_key=$2) and (review_status='pending' or (review_status='approved' and ends_at>now()-interval '3 hours')) limit 1",[digest,meta.nameKey])).length)throw new RoomError("That track is already queued or was recently featured.",409);
  const [used]=await query<{n:string}>("select coalesce(sum(octet_length(bytes)),0)::text as n from listening_tracks where bytes is not null");
  if(Number(used?.n??0)+encoded.bytes.length>BYTE_CAP)throw new RoomError("The listening room storage is full for now.",507);
  const [saved]=await query<{id:string}>("insert into listening_tracks(owner_id,title,artist,note,name_key,digest,duration_ms,bytes) values($1,$2,$3,$4,$5,$6,$7,$8) returning id",[user.id,meta.title,meta.artist,meta.note,meta.nameKey,digest,encoded.durationMs,encoded.bytes]);
  return saved.id;
 });
}
export async function reviewListeningTrack(staff:SessionUser,id:string,approve:boolean){
 return withTransaction(async query=>{
  await lock(query);await clean(query);
  const [track]=await query<Stored & {digest:string;name_key:string;has_audio:boolean}>("select t.id,t.owner_id,t.title,t.artist,t.note,t.review_status,t.duration_ms,t.digest,t.name_key,(t.bytes is not null) as has_audio from listening_tracks t where t.id=$1 for update",[id]);
  if(!track||track.review_status!=="pending"||!track.has_audio)throw new RoomError("That track is not awaiting review.",404);
  if(approve&&track.owner_id===staff.id)throw new RoomError("Another moderator must review your own track.",403);
  if(!approve){await query("update listening_tracks set review_status='rejected',reviewer_id=$2,reviewed_at=now(),bytes=null where id=$1",[id,staff.id]);return}
  await admit(query,track.owner_id);
  const [last]=await query<{owner_id:string;ends_at:string;available:boolean}>("select owner_id,ends_at,ends_at<=now()-interval '5 minutes' as available from listening_tracks where review_status='approved' and ends_at is not null order by ends_at desc limit 1");
  if(last?.owner_id===track.owner_id&&!last.available)throw new RoomError("Give another artist a turn or wait five minutes after the last track ends.",409);
  const [slot]=await query<{starts_at:string;ends_at:string;full:boolean}>("select greatest(now(),coalesce(max(ends_at),now())) as starts_at,greatest(now(),coalesce(max(ends_at),now()))+($1::int*interval '1 millisecond') as ends_at,greatest(now(),coalesce(max(ends_at),now()))+($1::int*interval '1 millisecond')>now()+interval '45 minutes' as full from listening_tracks where review_status='approved'",[track.duration_ms]);
  if(!slot||slot.full)throw new RoomError("The listening queue is full. Review another time.",409);
  const [count]=await query<{n:string}>("select count(*)::text as n from posts");if(Number(count?.n??0)>=MAX_POSTS)throw new RoomError("Post storage is full.",507);
  const [post]=await query<{id:string}>("insert into posts(author_id,body,reply_control,cabin_id) values($1,$2,'everyone','music') returning id",[track.owner_id,track.title+" by "+track.artist+(track.note?"\n"+track.note:"")]);
  await query("update listening_tracks set post_id=$2,review_status='approved',reviewer_id=$3,reviewed_at=now(),starts_at=$4,ends_at=$5 where id=$1",[id,post.id,staff.id,slot.starts_at,slot.ends_at]);
 });
}
export async function withdrawTrack(user:SessionUser,id:string,staff:boolean){
 await withTransaction(async query=>{
  await lock(query);const [t]=await query<{owner_id:string;post_id:string|null}>("select owner_id,post_id from listening_tracks where id=$1 for update",[id]);
  if(!t||(!staff&&t.owner_id!==user.id))throw new RoomError("Track not found.",404);
  await query("update listening_tracks set review_status='withdrawn',bytes=null where id=$1",[id]);
  if(t.post_id)await query("update posts set hidden=true where id=$1",[t.post_id]);
 });
}
const SAFE_VISIBLE=`t.review_status='approved' and t.bytes is not null and p.hidden=false and p.removed=false and not u.suspended and u.visibility='public' and ${publicAgeSql("u")}
 and exists(select 1 from cabin_members cm where cm.cabin_id='music' and cm.user_id=t.owner_id)
 and not exists(select 1 from blocks b where (b.blocker_id=$1 and b.blocked_id=u.id) or (b.blocker_id=u.id and b.blocked_id=$1))
 and not exists(select 1 from mutes m where m.muter_id=$1 and m.muted_id=u.id)
 and not exists(select 1 from muted_keywords mk where mk.user_id=$1 and position(lower(mk.phrase) in lower(p.body))>0)`;
const TRACK_COLS="t.id,t.owner_id,t.title,t.artist,t.note,t.review_status,t.duration_ms,t.starts_at,t.ends_at,t.post_id,u.handle";
function present(t:Stored){return{id:t.id,title:t.title,artist:t.artist,handle:t.handle,note:t.note,durationMs:t.duration_ms,startsAt:t.starts_at,endsAt:t.ends_at,postId:t.post_id,status:t.review_status}}
let lastRoomCleanup=0;
export async function roomDetails(user:SessionUser){
 if(Date.now()-lastRoomCleanup>60000){lastRoomCleanup=Date.now();await withTransaction(async query=>{await lock(query);await clean(query)}).catch(()=>undefined)}
 const cabin=await getCabin(user.id,"music"),staff=await isRoomStaff(user);
 const mine=await sql<Stored>(`select ${TRACK_COLS} from listening_tracks t join users u on u.id=t.owner_id where t.owner_id=$1 order by t.created_at desc limit 5`,[user.id]);
 const review=staff?await sql<Stored>(`select ${TRACK_COLS} from listening_tracks t join users u on u.id=t.owner_id where t.review_status='pending' and t.bytes is not null and t.created_at>now()-interval '7 days' and not u.suspended and u.visibility='public' and ${publicAgeSql("u")} order by t.created_at limit 20`):[];
 const rows=cabin?.joined?await sql<Stored>(`select ${TRACK_COLS} from listening_tracks t join users u on u.id=t.owner_id join posts p on p.id=t.post_id where ${SAFE_VISIBLE} and t.ends_at>now() order by t.starts_at limit 24`,[user.id]):[];
 const now=Date.now(),current=rows.find(row=>Date.parse(row.starts_at??"")<=now&&Date.parse(row.ends_at??"")>now);
 const thread=current?.post_id?await getThread(user,current.post_id):null;
 return{enabled:true,joined:Boolean(cabin?.joined),staff,serverTime:new Date(now).toISOString(),tracks:rows.map(present),ownTracks:mine.map(present),review:review.map(present),current:current?present(current):null,post:thread?.post??null,replies:thread?.replies.filter(p=>!p.hidden&&!p.removed).slice(-40)??[]};
}
export async function claimSeat(user:SessionUser){
 if(!(await getCabin(user.id,"music"))?.joined)throw new RoomError("Join the Music Cabin to listen.",403);
 await withTransaction(async query=>{await lock(query);await query("delete from listening_seats where expires_at<=now()");
 const [existing]=await query("select 1 from listening_seats where user_id=$1",[user.id]);
 const [count]=await query<{n:string}>("select count(*)::text as n from listening_seats");
 if(!existing&&Number(count?.n??0)>=LISTENING_SEATS)throw new RoomError("The listening room is full. Try again shortly.",429);
 await query("insert into listening_seats(user_id,expires_at) values($1,now()+interval '50 seconds') on conflict(user_id) do update set expires_at=excluded.expires_at",[user.id]);});
}
export async function leaveSeat(user:SessionUser){await sql("delete from listening_seats where user_id=$1",[user.id])}
export async function audioLength(user:SessionUser,id:string,review:boolean){
 if(review){if(!(await isRoomStaff(user)))return null;return sqlOne<{length:number}>(`select octet_length(t.bytes) as length from listening_tracks t join users u on u.id=t.owner_id where t.id=$1 and t.review_status='pending' and t.bytes is not null and t.created_at>now()-interval '7 days' and not u.suspended and u.visibility='public' and ${publicAgeSql("u")}`,[id]);}
 if(!(await getCabin(user.id,"music"))?.joined)return null;
 return sqlOne<{length:number}>(`select octet_length(t.bytes) as length from listening_tracks t join users u on u.id=t.owner_id join posts p on p.id=t.post_id where t.id=$2 and ${SAFE_VISIBLE} and t.starts_at<=now() and t.ends_at>now() and exists(select 1 from listening_seats s where s.user_id=$1 and s.expires_at>now())`,[user.id,id]);
}
export async function readAudio(user:SessionUser,id:string,review:boolean,start:number,count:number){
 // Recheck policy within the same locked transaction that meters bytes. Never include data for future tracks.
 if(review&&!(await isRoomStaff(user)))return null;
 const month=new Date().toISOString().slice(0,7);
 return withTransaction(async query=>{
  await lock(query);
  const [row]=review?await query<{bytes:Uint8Array}>(`select substring(t.bytes from $2::int for $3::int) as bytes from listening_tracks t join users u on u.id=t.owner_id where t.id=$1 and t.review_status='pending' and t.bytes is not null and t.created_at>now()-interval '7 days' and not u.suspended and u.visibility='public' and ${publicAgeSql("u")}`,[id,start+1,count]):
  await query<{bytes:Uint8Array}>(`select substring(t.bytes from $3::int for $4::int) as bytes from listening_tracks t join users u on u.id=t.owner_id join posts p on p.id=t.post_id where t.id=$2 and ${SAFE_VISIBLE} and t.starts_at<=now() and t.ends_at>now() and exists(select 1 from cabin_members cm where cm.cabin_id='music' and cm.user_id=$1) and exists(select 1 from listening_seats s where s.user_id=$1 and s.expires_at>now())`,[user.id,id,start+1,count]);
  if(!row||row.bytes.byteLength!==count)return null;
  const [spent]=await query<{served_bytes:string}>("select served_bytes::text from listening_bandwidth where month_key=$1",[month]);
  if(Number(spent?.served_bytes??0)+count>MONTHLY_BYTES)throw new RoomError("Listening room monthly transfer limit reached.",429);
  await query("insert into listening_bandwidth(month_key,served_bytes) values($1,$2) on conflict(month_key) do update set served_bytes=listening_bandwidth.served_bytes+excluded.served_bytes",[month,count]);
  return row.bytes;
 });
}
