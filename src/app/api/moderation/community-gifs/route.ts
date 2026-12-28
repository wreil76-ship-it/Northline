import {isResponse,requireUser} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {communityGifsEnabled,communityReviewQueue,validCommunityGif,reviewCommunityGif} from "@/lib/community-gifs";
import {cleanText} from "@/lib/text";
export async function GET(request:Request){
 const session=await requireUser(request,{reportReviewer:true});if(isResponse(session))return session;
 if(!communityGifsEnabled())return error("Community GIFs are not enabled.",404);
 return json({items:await communityReviewQueue(session.user.id)});
}
export async function POST(request:Request){
 const session=await requireUser(request,{mutate:true,reportReviewer:true});if(isResponse(session))return session;
 if(!communityGifsEnabled())return error("Community GIFs are not enabled.",404);
 const body=await readJson(request),note=cleanText(body?.note,200);
 if(!validCommunityGif(body?.id)||body?.confirm!==true||!["approve","reject"].includes(String(body.action))||(body.action==="reject"&&note.length<4))return error("Confirm the decision and provide a rejection reason.",400);
 const result=await reviewCommunityGif(session.user.id,body.id,body.action==="approve",note);
 return "error" in result?error(result.error??"GIF unavailable.",result.status):json({ok:true});
}
