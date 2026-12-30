import sharp from "sharp";
import {isResponse,requireUser} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {hitRateLimit,rateLimitRetryAfter} from "@/lib/rate-limit";
import {communityAssetKind} from "@/lib/community-gif-input";
import {communityGifsEnabled,validCommunityGif,readCommunityGifBytes,removeCommunityGif,communityLabels,submitCommunityGif} from "@/lib/community-gifs";

type Context={params:Promise<{id:string}>};
async function bytes(request:Request,context:Context){
 const params=new URL(request.url).searchParams,kind=communityAssetKind(params.get("kind")),report=params.get("report"),review=params.get("review")==="1"||report!==null,post=params.get("post"),browse=params.get("browse")==="1",still=params.get("still")==="1";
 const session=await requireUser(request,review?{reportReviewer:true}:{});if(isResponse(session))return session;
 const {id}=await context.params;
 if(!kind||(browse&&(review||post!==null))||(still&&(!browse||kind!=="gif"))||!communityGifsEnabled()||!validCommunityGif(id)||(post!==null&&!validCommunityGif(post))||(report!==null&&!validCommunityGif(report)))return error("GIF unavailable.",404);
 if(await hitRateLimit("community-gif-bytes:"+session.user.id,90,60000))return error("Try again shortly.",429);
 let result=await readCommunityGifBytes(session.user.id,id,true,review,post,report,kind,browse);
 if(!result)return error("GIF unavailable.",404);
 if(request.method!=="HEAD"){
   // Only authorized requests can consume quota; recheck actual bytes after
   // admission so a new child referral/withdrawal cannot be bypassed while waiting.
   if(await rateLimitRetryAfter([{bucket:(review?"community-gif-review-personal:":"community-gif-personal-daily:")+session.user.id,limit:review?50:100,windowMs:86400000},{bucket:review?"community-gif-review-global-daily":"community-gif-global-daily",limit:review?100:500,windowMs:86400000}]))return error("GIF playback capacity reached for now. Try again later.",429);
   result=await readCommunityGifBytes(session.user.id,id,false,review,post,report,kind,browse);
   if(!result)return error("GIF unavailable.",404);
 }
 // Render a bounded first frame only from successfully authorized, normalized GIF bytes.
 let payload=result.bytes;
 if(still&&payload){try{payload=await sharp(Buffer.from(payload),{pages:1,limitInputPixels:320*320}).webp({quality:75}).toBuffer();if(payload.byteLength>262144)return error("GIF unavailable.",404);}catch{return error("GIF unavailable.",404);}}
 return new Response(payload?new Uint8Array(payload):null,{headers:{"Content-Type":"image/webp",...(!still||payload?{"Content-Length":String(payload?.byteLength??result.length)}:{}),"Cache-Control":"private, no-store, no-transform","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow, noarchive"}});
}
export const GET=bytes;
export const HEAD=bytes;
export async function DELETE(request:Request,context:Context){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
 const {id}=await context.params;
 const params=new URL(request.url).searchParams,kind=communityAssetKind(params.get("kind"));
 if(!kind||!validCommunityGif(id))return error("GIF unavailable.",404);
 const result=await removeCommunityGif(session.user.id,id,params.get("unlist")==="1",kind);
 return "error" in result?error(result.error??"GIF unavailable.",result.status):json({ok:true});
}

export async function POST(request:Request,context:Context){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
 const {id}=await context.params;
 if(!communityGifsEnabled()||!validCommunityGif(id))return error("GIF unavailable.",404);
 if(await hitRateLimit("community-gif-upload:"+session.user.id,3,60000))return error("Try submitting again shortly.",429);
 const body=await readJson(request),kind=communityAssetKind(body?.kind);
 if(!kind)return error("Choose GIF or meme.",400);
 if(body?.contribute!==true||body?.rights!==true||typeof body.credit!=="boolean")return error("Confirm your permission and choice to submit this GIF for community reuse.",400);
 const labels=communityLabels(body.title,body.tags,true);
 if(!labels)return error("Use a short descriptive title and up to five word tags, without contact information or links.",400);
 const result=await submitCommunityGif(session.user.id,id,{...labels,credit:body.credit},kind);
 return "error" in result?error(result.error??"GIF unavailable.",result.status):json({ok:true,reviewStatus:"pending"});
}
