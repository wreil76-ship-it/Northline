import {isResponse,requireUser} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {readBodyLimited} from "@/lib/images";
import {hitRateLimit} from "@/lib/rate-limit";
import {COMMUNITY_GIF_LIMITS as L,communityAssetKind} from "@/lib/community-gif-input";
import {communityGifsEnabled,communityLabels,communitySearchTerm,ownCommunityGifs,searchCommunityGifs,uploadCommunityGif} from "@/lib/community-gifs";

export async function GET(request:Request){
 const session=await requireUser(request);if(isResponse(session))return session;
 const enabled=communityGifsEnabled(),kind=communityAssetKind(new URL(request.url).searchParams.get("kind"));
 if(!kind)return error("Choose GIF or meme.",400);
 return json({enabled,items:await ownCommunityGifs(session.user.id,!enabled,kind)});
}
const uploadAdmission=globalThis as unknown as {giverCommunityGifUploadActive?:boolean};
export async function POST(request:Request){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
 if(!communityGifsEnabled())return error("Community GIFs are not enabled.",404);
 if(request.headers.get("content-type")?.startsWith("application/json")){
   if(await hitRateLimit("community-gif-search:"+session.user.id,30,60000))return error("Try searching again shortly.",429);
   const body=await readJson(request),term=communitySearchTerm(body?.q??""),kind=communityAssetKind(body?.kind);
   if(!kind)return error("Choose GIF or meme.",400);
   const handle=body?.uploader??null;
   if(term===null||(handle!==null&&(typeof handle!=="string"||!/^[a-z0-9._]{3,20}$/.test(handle))))return error("Use a short search term.",400);
   return json({items:await searchCommunityGifs(session.user.id,term,handle,kind)});
 }
 if(await hitRateLimit("community-gif-upload:"+session.user.id,3,60000))return error("Try uploading again shortly.",429);
 // Fail fast before multipart buffering or decoding; no queue of large requests.
 if(uploadAdmission.giverCommunityGifUploadActive)return error("Another GIF is processing. Try again in a moment.",429);
 uploadAdmission.giverCommunityGifUploadActive=true;
 try {
 const input=await readBodyLimited(request,L.inputBytes+16384,30000);if(!input)return error("GIFs must be 4 MiB or smaller and uploads must complete within 30 seconds.",413);
 const form=await new Request(request.url,{method:"POST",headers:{"content-type":request.headers.get("content-type")??""},body:new Uint8Array(input)}).formData().catch(()=>null);
 const kind=communityAssetKind(form?.get("kind"));if(!kind)return error("Choose GIF or meme.",400);
 const file=form?.get("file"),listed=form?.get("contribute")==="true",credit=form?.get("credit")==="true";
 if(!(file instanceof File)||file.size>L.inputBytes||form?.get("rights")!=="true")return error("Choose your own GIF and confirm sharing rights.",400);
 let tags:unknown=[];try{tags=JSON.parse(String(form?.get("tags")??"[]"));}catch{return error("Use short descriptive tags.",400);}
 const labels=communityLabels(form?.get("title")??"",tags,listed);
 if(!labels)return error("Use a short descriptive title and up to five word tags, without contact information or links.",400);
 const result=await uploadCommunityGif(session.user.id,Buffer.from(await file.arrayBuffer()),{listed,credit,...labels},kind);
 return "error" in result?error(result.error??"GIF unavailable.",result.status):json({id:result.id,reviewStatus:result.reviewStatus},result.status);
 }finally{uploadAdmission.giverCommunityGifUploadActive=false;}
}
