// Ordinary approved/listed direct playback only; default and privileged audio
// still use the canonical proxy. The browser sees a random play ID, never an
// object ID, member identity or server credential.
import {randomBytes,randomUUID,timingSafeEqual} from "node:crypto";
import {sqlOne,withTransaction,type SqlQuery} from "./db";
import {rateLimitRetryAfter} from "./rate-limit";
import {lockChildSafetyHoldGate} from "./child-safety-holds";
import {audioAsset,claimPodcastWorkerNonce,prunePodcastDirectGrants} from "./podcasts";
import {directPodcastOrigin,remoteCapabilityHash,REMOTE_PODCAST_LIMITS as R,type DirectWorkerScope} from "./podcast-worker-client";
import {mediaRange} from "./media-range";
import {reserveDirectPodcastBytes} from "./podcast-direct-budget";
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HEX=/^[a-f0-9]{64}$/;
const DENY={allowed:false} as const;
const ALLOW={allowed:true} as const;
type Grant={play_id:string;episode_id:string;user_id:string;session_id:string;object_id:string;media_id:string;remote_length:number;bootstrap_hash:string|null;cookie_hash:string|null};
type RequestRow={request_id:string;method:"GET"|"HEAD";response_status:number;length:number;range_start:number|null;range_end:number|null;next_start:number|null;count:number;phase:number;completed:boolean};
export type DirectAdmission={allowed:true;objectId:string;length:number;start:number|null;end:number|null;count:number;status:200|206};
type Decision=typeof DENY|typeof ALLOW|DirectAdmission;
const equal=(a:string|null,b:string)=>!!a&&HEX.test(a)&&HEX.test(b)&&timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));
async function currentGrant(q:SqlQuery,grant:Grant){
 const {asset}=await audioAsset(q,grant.user_id,grant.session_id,grant.episode_id,"ordinary",null);
 return Boolean(asset&&asset.id===grant.media_id&&asset.object_id===grant.object_id&&Number(asset.length)===grant.remote_length);
}
const freshGrant=(q:SqlQuery,id:string)=>q<Grant>("select * from podcast_direct_grants where play_id=$1 and expires_at>now() and absolute_expires_at>now() for update",[id]);
export async function createDirectPodcastGrant(viewer:string,sessionId:string,episodeId:string){
 const mediaOrigin=directPodcastOrigin();if(!mediaOrigin||!ID.test(episodeId))return null;
 const playId=randomUUID(),bootstrapToken=randomBytes(32).toString("hex");
 return withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);
  const {asset}=await audioAsset(q,viewer,sessionId,episodeId,"ordinary",null);
  if(!asset?.object_id||!ID.test(asset.object_id)||!Number.isSafeInteger(Number(asset.length))||Number(asset.length)<1||Number(asset.length)>R.episodeBytes)return null;
  await prunePodcastDirectGrants(q);
  const [usage]=await q<{total:number;mine:number}>("select count(*)::int as total,count(*) filter(where session_id=$1)::int as mine from podcast_direct_grants",[sessionId]);
  if(usage.total>=64||usage.mine>=4)return null;
  await q("insert into podcast_direct_grants(play_id,episode_id,user_id,session_id,object_id,media_id,remote_length,bootstrap_hash,expires_at,absolute_expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '30 seconds',now()+interval '65 minutes')",[playId,episodeId,viewer,sessionId,asset.object_id,asset.id,Number(asset.length),remoteCapabilityHash(bootstrapToken)]);
  return {playId,bootstrapToken,mediaOrigin};
 });
}
export async function renewDirectPodcastGrant(viewer:string,sessionId:string,id:string){
 if(!ID.test(id))return false;
 return withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);await prunePodcastDirectGrants(q);
  if(!directPodcastOrigin())return false;
  const [grant]=await freshGrant(q,id);
  if(!grant||grant.user_id!==viewer||grant.session_id!==sessionId||!grant.cookie_hash||!await currentGrant(q,grant))return false;
  await q("update podcast_direct_grants set expires_at=least(now()+interval '2 minutes',absolute_expires_at) where play_id=$1",[id]);return true;
 });
}
export async function revokeDirectPodcastGrant(viewer:string,sessionId:string,id:string){
 if(!ID.test(id))return false;
 // Revoke remains usable even if the feature has been paused; no response reveals
 // whether a play ID belongs to anyone else.
 await withTransaction(async q=>{await lockChildSafetyHoldGate(q);await prunePodcastDirectGrants(q);await q("delete from podcast_direct_grants where play_id=$1 and user_id=$2 and session_id=$3",[id,viewer,sessionId]);});
 return true;
}
export async function authorizeDirectPodcast(scope:DirectWorkerScope,nonce:string):Promise<Decision>{
 if(!directPodcastOrigin()||!await claimPodcastWorkerNonce(nonce))return DENY;
 // Share the existing proxy request limits. This transaction is completed before
 // taking the hold gate; the full session and visibility check still happens below.
 if(scope.op==="direct-open"){
  const grant=await sqlOne<{user_id:string;cookie_hash:string|null}>("select user_id,cookie_hash from podcast_direct_grants where play_id=$1 and expires_at>now()",[scope.id]);
  if(!grant||!equal(grant.cookie_hash,scope.capability)||await rateLimitRetryAfter([{bucket:`podcast-audio-requests:${grant.user_id}`,limit:60,windowMs:60_000},{bucket:"podcast-audio-requests-global",limit:300,windowMs:60_000}])!==null)return DENY;
 }
 return withTransaction(async q=>{
  await lockChildSafetyHoldGate(q);await prunePodcastDirectGrants(q);
  const [grant]=await freshGrant(q,scope.id);if(!grant||!await currentGrant(q,grant))return DENY;
  if(scope.op==="direct-bootstrap"){
   if(grant.cookie_hash||!equal(grant.bootstrap_hash,remoteCapabilityHash(scope.capability))||!HEX.test(scope.cookieHash))return DENY;
   // A fresh nonce cannot reuse a consumed bootstrap token.
   await q("update podcast_direct_grants set bootstrap_hash=null,cookie_hash=$2,expires_at=least(now()+interval '2 minutes',absolute_expires_at) where play_id=$1",[scope.id,scope.cookieHash]);return ALLOW;
  }
  if(!equal(grant.cookie_hash,scope.capability))return DENY;
  if(scope.op==="direct-open"){
   const head=scope.method==="HEAD",length=grant.remote_length;
   if(head&&scope.range!==null)return DENY;
   const range=head?null:mediaRange(scope.range,length);if(range==="invalid")return DENY;
   const start=head?null:range?.start??0,end=head?null:range?.end??length-1,count=head?0:end!-start!+1,status=range?206:200;
   const [duplicate]=await q("select 1 from podcast_direct_requests where request_id=$1",[scope.requestId]);if(duplicate)return DENY;
   const [usage]=await q<{total:number;mine:number;active:number}>("select count(*)::int as total,count(*) filter(where play_id=$1)::int as mine,count(*) filter(where not completed and expires_at>now())::int as active from podcast_direct_requests",[scope.id]);
   if(usage.total>=16384||usage.mine>=4096||usage.active>=128)return DENY;
   // Exact response budget is reserved once, never refunded, before any worker bytes.
   if(!head&&!await reserveDirectPodcastBytes(q,grant.user_id,count))return DENY;
   await q("insert into podcast_direct_requests(request_id,play_id,method,response_status,length,range_start,range_end,next_start,count,expires_at) values($1,$2,$3,$4,$5,$6,$7,$6,$8,now()+interval '30 seconds')",[scope.requestId,scope.id,scope.method,status,length,start,end,count]);
   return {allowed:true,objectId:grant.object_id,length,start,end,count,status};
  }
  if(scope.objectId!==grant.object_id)return DENY;
  const [request]=await q<RequestRow>("select * from podcast_direct_requests where request_id=$1 and play_id=$2 and expires_at>now() and not completed for update",[scope.requestId,scope.id]);
  if(!request||request.length!==grant.remote_length)return DENY;
  if(scope.op==="direct-head"){
   if(request.method!=="HEAD")return DENY;
   await q("update podcast_direct_requests set phase=$2,completed=$3,expires_at=now()+interval '30 seconds' where request_id=$1",[scope.requestId,request.phase===0?1:0,request.phase===1]);return ALLOW;
  }
  if(request.method!=="GET"||request.next_start===null||request.range_end===null||scope.start!==request.next_start||scope.end!==Math.min(request.range_end,request.next_start+R.rangeBytes-1))return DENY;
  const second=request.phase===1,next=second?scope.end+1:request.next_start;
  await q("update podcast_direct_requests set phase=$2,next_start=$3,completed=$4,expires_at=now()+interval '30 seconds' where request_id=$1",[scope.requestId,second?0:1,next,second&&next===request.range_end+1]);
  return ALLOW;
 });
}
