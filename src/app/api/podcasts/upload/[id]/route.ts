import { requireUser,isResponse } from "@/lib/guard";
import { error,json } from "@/lib/http";
import { rateLimitRetryAfter } from "@/lib/rate-limit";
import { canUploadPodcasts,validPodcastRef,receivePodcast } from "@/lib/podcasts";
export const runtime="nodejs";
export async function PUT(request:Request,{params}:{params:Promise<{id:string}>}){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
 const {id}=await params;if(!validPodcastRef(id)||!await canUploadPodcasts(session.user))return error("Upload draft unavailable.",404);
 if(request.headers.get("x-giver-podcast-rights")!=="original-spoken-audio-authorized")return error("Confirm rights for this recording before uploading.",400);
 if(request.headers.get("content-type")!=="application/octet-stream")return error("Choose a supported audio file.",415);
 const retry=await rateLimitRetryAfter([{bucket:`podcast-upload:${session.user.id}`,limit:3,windowMs:86_400_000},{bucket:"podcast-upload-global",limit:6,windowMs:86_400_000}]);
 if(retry!==null)return json({error:"Podcast upload processing limit reached. Try again later."},429,{"retry-after":String(retry)});
 const result=await receivePodcast(session.user.id,session.sessionId,id,request);
 return "error" in result?error(result.error??"Could not upload episode.",result.status):json({ok:true,id:result.id,queued:result.status===202},result.status);
}
