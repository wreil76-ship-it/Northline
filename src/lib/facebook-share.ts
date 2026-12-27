// Public Facebook short-link resolution uses only a bounded HEAD request and the
// official tokenless oEmbed metadata endpoint. Never follow arbitrary redirects,
// read remote video bytes, render provider HTML, or forward member credentials.
import {parseSocialVideo,type SocialVideo} from "./social-video";

type Fetcher=typeof fetch;
const permittedRedirect=new Set([301,302,303,307,308]);
function requestOptions(method:"HEAD"|"GET"):RequestInit {
  return {method,cache:"no-store",redirect:"manual",credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(4000)};
}
async function boundedJson(response:Response,allowError=false):Promise<Record<string,unknown>|null>{
  if((!response.ok&&!allowError)||!response.body)return null;
  const rd=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {value,done}=await rd.read();if(done)break;if(!value)continue;size+=value.length;if(size>65536){await rd.cancel();return null;}chunks.push(value);}
    const data=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return data&&typeof data==="object"&&!Array.isArray(data)?data:null;
  }catch{return null;}finally{rd.releaseLock();}
}
function verifiedOfficialFrame(html:unknown,expected:SocialVideo,kind:"post"|"video"=expected.post?"post":"video"):boolean{
  if(typeof html!=="string"||html.length>60000)return false;
  const src=html.match(/<iframe\b[^>]*\ssrc\s*=\s*["']([^"']+)["']/i)?.[1];
  if(!src)return false;
  try{
    const frame=new URL(src.replace(/&amp;/gi,"&"));
    const href=frame.searchParams.getAll("href");
    const dest=href.length===1?parseSocialVideo(href[0]):null;
    return frame.origin==="https://www.facebook.com"&&!frame.username&&!frame.password&&
      frame.pathname===`/plugins/${kind}.php`&&dest?.url===expected.url&&!dest?.short;
  }catch{return false;}
}
function genericVideoUnknownError(body:Record<string,unknown>|null):boolean{
  const value=body?.error;if(!value||typeof value!=="object"||Array.isArray(value))return false;
  const error=value as Record<string,unknown>;
  return error.type==="OAuthException"&&error.code===1&&error.error_subcode===undefined&&
    error.error_user_title===undefined&&error.error_user_msg===undefined&&typeof error.message==="string"&&
    /^An unknown error has occurred\.?$/i.test(error.message.trim());
}
export async function resolveFacebookShare(raw:string,fetcher:Fetcher=fetch):Promise<SocialVideo|null>{
  let candidate=parseSocialVideo(raw);
  if(!candidate?.short||candidate.provider!=="Facebook")return null;
  try{
    for(let hop=0;hop<2&&candidate.short;hop++){
      const res=await fetcher(candidate.url,requestOptions("HEAD"));
      if(!permittedRedirect.has(res.status))return null;
      const next=res.headers.get("location");if(!next)return null;
      const parsed=parseSocialVideo(new URL(next,candidate.url).href);
      if(!parsed||parsed.provider!=="Facebook"||parsed.url===candidate.url)return null;
      candidate=parsed;
    }
    if(candidate.short||!candidate.frame)return null;
    const endpoint=candidate.post?"oembed_post":"oembed_video";
    const canonicalUrl=candidate.url;
    const metadataUrl=(name:"oembed_post"|"oembed_video")=>"https://graph.facebook.com/v27.0/"+name+"?"+new URLSearchParams({url:canonicalUrl,omitscript:"true",useiframe:"true"});
    const result=await fetcher(metadataUrl(endpoint),requestOptions("GET"));
    if(result.ok){
      const meta=await boundedJson(result);
      return meta?.provider_name==="Facebook"&&verifiedOfficialFrame(meta.html,candidate)?candidate:null;
    }
    // Some public reels return Meta's generic unknown error on oembed_video
    // while its official oembed_post endpoint confirms an embed for that exact
    // reel. Do not try the alternate on private/restricted content responses,
    // rate-limit/authentication errors, invalid metadata or network failures.
    const isReel=/^\/reel\/[0-9]{1,24}\/$/.test(new URL(candidate.url).pathname);
    if(!isReel||candidate.post||result.status!==500)return null;
    const failure=await boundedJson(result,true);
    if(!genericVideoUnknownError(failure))return null;
    const alternate=await boundedJson(await fetcher(metadataUrl("oembed_post"),requestOptions("GET")));
    if(alternate?.provider_name!=="Facebook"||alternate.type!=="rich"||!verifiedOfficialFrame(alternate.html,candidate,"post"))return null;
    // The confirmed official post embed points at the same public reel. Its
    // official mobile post plugin redirects to the video player; return the
    // canonical reel for the existing web/iPhone/Android video player contract.
    // Never return provider HTML, query parameters or an arbitrary frame URL.
    return candidate;
  }catch{return null;}
}
type Cached={expires:number;promise:Promise<SocialVideo|null>};
const cache=new Map<string,Cached>();
const users=new Map<string,{until:number;count:number}>();
let hour={until:0,count:0};
export async function lookupFacebookShare(memberId:string,raw:string):Promise<SocialVideo|null>{
  const parsed=parseSocialVideo(raw);if(!parsed?.short)return null;
  const now=Date.now();
  for(const [url,entry] of cache)if(entry.expires<=now)cache.delete(url);
  const old=cache.get(parsed.url);if(old&&old.expires>now)return old.promise;
  for(const [id,v] of users)if(v.until<=now)users.delete(id);
  if(hour.until<=now)hour={until:now+3600000,count:0};
  const counter=users.get(memberId)??{until:now+60000,count:0};
  if(hour.count>=200||counter.count>=12||(!users.has(memberId)&&users.size>=512))return null;
  hour.count++;counter.count++;users.set(memberId,counter);
  if(cache.size>=256)cache.delete(cache.keys().next().value!);
  // The bounded in-memory cache is never associated with the viewer identity.
  const entry:Cached={expires:now+60000,promise:resolveFacebookShare(parsed.url)};
  cache.set(parsed.url,entry);
  const result=await entry.promise;
  const ttl=result?300000:30000;entry.expires=Date.now()+ttl;
  setTimeout(()=>{if(cache.get(parsed.url)===entry)cache.delete(parsed.url);},ttl).unref();
  return result;
}
