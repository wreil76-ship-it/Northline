import {requireUser,isResponse} from "@/lib/guard";
import {parseAdminHandles} from "@/lib/admin";
import {error,json,readJson} from "@/lib/http";
import {hitRateLimit} from "@/lib/rate-limit";
import {approvePodcastCreator,exactPodcastCreatorHandle,podcastCreatorSlot,revokePodcastCreator} from "@/lib/podcast-creators";
import {validPodcastRef} from "@/lib/podcasts";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const owner=(handle:string)=>parseAdminHandles().includes(handle.toLowerCase());
export async function GET(request:Request){
 const session=await requireUser(request,{admin:true});if(isResponse(session))return session;
 if(!owner(session.user.handle))return error("Owner access required.",403);
 if(await hitRateLimit("podcast-creator-slot-read:"+session.user.id,30,60_000))return error("Try again shortly.",429);
 const result=await podcastCreatorSlot(session.user.id,session.sessionId);
 return "error" in result?error(result.error??"Creator enrollment unavailable.",result.status):json({creator:result.creator});
}
export async function POST(request:Request){
 const session=await requireUser(request,{admin:true,mutate:true});if(isResponse(session))return session;
 if(!owner(session.user.handle))return error("Owner access required.",403);
 if(await hitRateLimit("podcast-creator-slot-write:"+session.user.id,10,60_000))return error("Try again shortly.",429);
 const body=await readJson(request);if(!body||body.confirmed!==true)return error("Explicit confirmation required.",400);
 const keys=Object.keys(body).sort().join(",");
 if(body.action==="approve"&&keys==="action,confirmed,handle"){
  const handle=exactPodcastCreatorHandle(body.handle);if(!handle)return error("Enter one exact existing handle.",400);
  const result=await approvePodcastCreator(session.user.id,session.sessionId,handle);
  return "error" in result?error(result.error??"Creator enrollment unavailable.",result.status):json({creator:result.creator},result.status);
 }
 if(body.action==="revoke"&&keys==="accountId,action,confirmed"&&validPodcastRef(body.accountId)){
  const result=await revokePodcastCreator(session.user.id,session.sessionId,body.accountId);
  return "error" in result?error(result.error??"Creator enrollment unavailable.",result.status):json({creator:result.creator,cancelledJobs:result.cancelledJobs,remoteMediaPurgePending:result.remoteMediaPurgePending},result.status);
 }
 return error("Invalid creator enrollment request.",400);
}
