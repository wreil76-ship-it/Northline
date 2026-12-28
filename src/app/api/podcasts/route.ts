import { requireUser,isResponse } from "@/lib/guard";
import { error,json,readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { podcastsEnabled,canUploadPodcasts,validPodcastRef,podcastMetadata,podcastDirectory,ownPodcasts,createPodcastShow,preparePodcast,removePodcast,listPodcastShow,savePodcast,refreshRemotePodcasts } from "@/lib/podcasts";
import { PODCAST_LIMITS } from "@/lib/podcast-input";
import { remotePodcastSelected,REMOTE_PODCAST_LIMITS } from "@/lib/podcast-worker-client";
export async function GET(request:Request){
 const session=await requireUser(request);if(isResponse(session))return session;if(session.user.age_band!=="adult")return error("Adult eligibility required.",403);
 const params=new URL(request.url).searchParams,enabled=podcastsEnabled(),canUpload=await canUploadPodcasts(session.user);
 if(params.get("config")==="1")return json({enabled});
 if(params.get("mine")==="1"){const limits=remotePodcastSelected()?REMOTE_PODCAST_LIMITS:PODCAST_LIMITS;return json({enabled,canUpload,remote:remotePodcastSelected(),...await ownPodcasts(session.user.id),limits:{inputBytes:limits.inputBytes,durationSeconds:limits.durationSeconds}});}
 const id=params.get("showId");if(id!==null&&!validPodcastRef(id))return error("Show unavailable.",404);
 if(await hitRateLimit(`podcast-directory:${session.user.id}`,40,60_000))return error("Try again shortly.",429);
 const result=await podcastDirectory(session.user.id,id);
 if(id&&enabled&&!result.shows.length)return error("Show unavailable.",404);
 return json({enabled,canUpload,...result});
}
export async function POST(request:Request){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;if(session.user.age_band!=="adult")return error("Adult eligibility required.",403);
 if(await hitRateLimit(`podcast-manage:${session.user.id}`,20,60_000))return error("Try again shortly.",429);
 const body=await readJson(request);if(!body)return error("Invalid request.",400);
 let result;
 if(body.action==="refresh_remote_jobs"&&await canUploadPodcasts(session.user)){result=await refreshRemotePodcasts(session.user.id,session.sessionId);}
 else if(body.action==="create_show"&&await canUploadPodcasts(session.user)){
  const meta=podcastMetadata(body.title,body.description);if(!meta)return error("Enter a short, privacy-safe title and description without links or personal information.",400);result=await createPodcastShow(session.user.id,meta);
 }else if(body.action==="prepare_episode"&&await canUploadPodcasts(session.user)&&validPodcastRef(body.showId)&&body.rightsConfirmed===true){
  const meta=podcastMetadata(body.title,body.description,100);if(!meta)return error("Enter a short, privacy-safe title and description without links or personal information.",400);result=await preparePodcast(session.user.id,body.showId,meta);
 }else if((body.action==="remove_episode"||body.action==="remove_show")&&validPodcastRef(body.id)&&body.confirmed===true){
  result=await removePodcast(session.user.id,body.id,body.action==="remove_show");
 }else if(body.action==="list_show"&&validPodcastRef(body.id)&&typeof body.listed==="boolean"){
  result=await listPodcastShow(session.user.id,body.id,body.listed);
 }else if(body.action==="save_show"&&validPodcastRef(body.id)&&typeof body.saved==="boolean"){
  result=await savePodcast(session.user.id,body.id,body.saved);
 }else return error("That hosting action is unavailable or missing confirmation.",400);
 return "error" in result?error(result.error??"Podcast action unavailable.",result.status):json({ok:true,id:result.id,...("remoteMediaPurgePending" in result?{remoteMediaPurgePending:result.remoteMediaPurgePending}:{})},result.status);
}
