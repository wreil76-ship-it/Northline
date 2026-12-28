import {requireUser,isResponse} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {hitRateLimit} from "@/lib/rate-limit";
import {createDirectPodcastGrant,renewDirectPodcastGrant,revokeDirectPodcastGrant} from "@/lib/podcast-direct";
import {validPodcastRef} from "@/lib/podcasts";
export const runtime="nodejs";
export async function POST(request:Request){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
 if(session.user.age_band!=="adult")return error("Adult eligibility required.",403);
 if(await hitRateLimit("podcast-direct-actions:"+session.user.id,20,60_000))return error("Try again shortly.",429);
 const body=await readJson(request);if(!body||Array.isArray(body))return error("Invalid playback request.",400);
 const keys=Object.keys(body).sort().join(",");
 try{
  if(body.action==="create"&&keys==="action,episodeId,mode"&&body.mode==="ordinary"&&validPodcastRef(body.episodeId)){
   const grant=await createDirectPodcastGrant(session.user.id,session.sessionId,body.episodeId);
   return grant?json(grant,201):error("Direct playback unavailable. Use the Giv’er player.",404);
  }
  if(keys==="action,playId"&&validPodcastRef(body.playId)){
   if(body.action==="renew")return await renewDirectPodcastGrant(session.user.id,session.sessionId,body.playId)?json({ok:true}):error("Direct playback unavailable.",404);
   if(body.action==="revoke")return await revokeDirectPodcastGrant(session.user.id,session.sessionId,body.playId)?json({ok:true}):error("Invalid playback request.",400);
  }
 }catch{return error("Direct playback unavailable. Use the Giv’er player.",503);}
 return error("Invalid playback request.",400);
}
