import {isResponse,requireUser} from "@/lib/guard";
import {error,json} from "@/lib/http";
import {hitRateLimit,rateLimitRetryAfter} from "@/lib/rate-limit";
import {communityGifsEnabled,validCommunityGif,readCommunityGifBytes,removeCommunityGif} from "@/lib/community-gifs";

type Context={params:Promise<{id:string}>};
async function bytes(request:Request,context:Context){
 const params=new URL(request.url).searchParams,report=params.get("report"),review=params.get("review")==="1"||report!==null,post=params.get("post");
 const session=await requireUser(request,review?{reportReviewer:true}:{});if(isResponse(session))return session;
 const {id}=await context.params;
 if(!communityGifsEnabled()||!validCommunityGif(id)||(post!==null&&!validCommunityGif(post))||(report!==null&&!validCommunityGif(report)))return error("GIF unavailable.",404);
 if(await hitRateLimit("community-gif-bytes:"+session.user.id,90,60000))return error("Try again shortly.",429);
 const result=await readCommunityGifBytes(session.user.id,id,request.method==="HEAD",review,post,report);
 if(!result)return error("GIF unavailable.",404);
 if(request.method!=="HEAD"&&await rateLimitRetryAfter([{bucket:"community-gif-personal-daily:"+session.user.id,limit:100,windowMs:86400000},{bucket:"community-gif-global-daily",limit:500,windowMs:86400000}]))return error("GIF playback capacity reached for now. Try again later.",429);
 return new Response(result.bytes?new Uint8Array(result.bytes):null,{headers:{"Content-Type":"image/webp","Content-Length":String(result.length),"Cache-Control":"private, no-store, no-transform","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow, noarchive"}});
}
export const GET=bytes;
export const HEAD=bytes;
export async function DELETE(request:Request,context:Context){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
 const {id}=await context.params;
 if(!communityGifsEnabled()||!validCommunityGif(id))return error("GIF unavailable.",404);
 const result=await removeCommunityGif(session.user.id,id,new URL(request.url).searchParams.get("unlist")==="1");
 return "error" in result?error(result.error??"GIF unavailable.",result.status):json({ok:true});
}
