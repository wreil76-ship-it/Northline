import {requireUser,isResponse} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {podcastsEnabled,podcastReviewQueue,reviewPodcast,validPodcastRef} from "@/lib/podcasts";
import {hitRateLimit} from "@/lib/rate-limit";
export async function GET(request:Request){
 const session=await requireUser(request,{reportReviewer:true});if(isResponse(session))return session;if(session.user.age_band!=="adult")return error("Adult eligibility required.",403);
 return json({enabled:podcastsEnabled(),episodes:await podcastReviewQueue(session.user.id)});
}
export async function POST(request:Request){
 const session=await requireUser(request,{mutate:true,reportReviewer:true});if(isResponse(session))return session;if(session.user.age_band!=="adult")return error("Adult eligibility required.",403);
 if(await hitRateLimit(`podcast-review:${session.user.id}`,30,60_000))return error("Try again shortly.",429);
 const body=await readJson(request);
 if(!body||!validPodcastRef(body.id)||body.confirmed!==true||!["approve","reject"].includes(String(body.action)))return error("Confirm a review decision.",400);
 const result=await reviewPodcast(session.user.id,session.sessionId,body.id,body.action==="approve");return "error" in result?error(result.error??"Review unavailable.",result.status):json({ok:true});
}
