// Official TikTok short-link resolution: only bounded HEAD redirects on known
// public link shapes, then bounded oEmbed JSON. No video, thumbnails, provider
// HTML rendering, member cookies or arbitrary redirect targets.
import {parseSocialVideo,type SocialVideo} from "./social-video";

type Fetcher=typeof fetch;
const redirects=new Set([301,302,303,307,308]);
function options(method:"HEAD"|"GET"):RequestInit {
  return {method,cache:"no-store",redirect:"manual",credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(4000)};
}
async function boundedJson(response:Response):Promise<Record<string,unknown>|null>{
  if(!response.ok||!response.body)return null;
  const reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;if(!value)continue;size+=value.length;if(size>65536){await reader.cancel();return null;}chunks.push(value);}
    const data=JSON.parse(Buffer.concat(chunks).toString("utf8"));return data&&typeof data==="object"&&!Array.isArray(data)?data:null;
  }catch{return null;}finally{reader.releaseLock();}
}
function verifiedMetadata(meta:Record<string,unknown>|null,expected:SocialVideo):boolean{
  if(meta?.provider_name!=="TikTok"||meta.type!=="video"||typeof meta.html!=="string"||meta.html.length>60000)return false;
  const expectedPath=new URL(expected.frame).pathname;
  const id=expectedPath.split("/").at(-1);
  if(!id||meta.embed_product_id!==undefined&&meta.embed_product_id!==id)return false;
  const src=meta.html.match(/<iframe\b[^>]*\ssrc\s*=\s*["']([^"']+)["']/i)?.[1];
  if(src){
    try{const frame=new URL(src.replace(/&amp;/gi,"&"));return frame.origin==="https://www.tiktok.com"&&!frame.username&&!frame.password&&frame.pathname===expectedPath;}
    catch{return false;}
  }
  // Older official oEmbed responses contain a blockquote rather than the
  // current player iframe. Validate its video ID and canonical URL as data;
  // never use/render returned markup or TikTok's external embed script.
  const block=meta.html.match(/<blockquote\b[^>]*>/i)?.[0];
  const blockId=block?.match(/\sdata-video-id\s*=\s*["']([0-9]{1,24})["']/i)?.[1];
  const cite=block?.match(/\scite\s*=\s*["']([^"']+)["']/i)?.[1];
  const parsed=cite?parseSocialVideo(cite.replace(/&amp;/gi,"&")):null;
  return blockId===id&&parsed?.provider==="TikTok"&&!parsed.short&&parsed.url===expected.url;
}
export async function resolveTikTokShare(raw:string,fetcher:Fetcher=fetch):Promise<SocialVideo|null>{
  let candidate=parseSocialVideo(raw);
  if(!candidate?.short||candidate.provider!=="TikTok")return null;
  try{
    const seen=new Set<string>();
    for(let hop=0;hop<3&&candidate.short;hop++){
      if(seen.has(candidate.url))return null;seen.add(candidate.url);
      const res=await fetcher(candidate.url,options("HEAD"));
      if(!redirects.has(res.status))return null;
      const next=res.headers.get("location");if(!next||next.length>2048)return null;
      const parsed=parseSocialVideo(new URL(next,candidate.url).href);
      if(!parsed||parsed.provider!=="TikTok"||seen.has(parsed.url))return null;
      candidate=parsed;
    }
    if(candidate.short||!candidate.frame)return null;
    const url="https://www.tiktok.com/oembed?"+new URLSearchParams({url:candidate.url});
    const meta=await boundedJson(await fetcher(url,options("GET")));
    return verifiedMetadata(meta,candidate)?candidate:null;
  }catch{return null;}
}
type Cached={expires:number;promise:Promise<SocialVideo|null>};
const cache=new Map<string,Cached>();
const users=new Map<string,{until:number;count:number}>();
let hour={until:0,count:0};
export async function lookupTikTokShare(memberId:string,raw:string):Promise<SocialVideo|null>{
  const parsed=parseSocialVideo(raw);if(parsed?.provider!=="TikTok"||!parsed.short)return null;
  const now=Date.now();
  for(const [url,entry] of cache)if(entry.expires<=now)cache.delete(url);
  const old=cache.get(parsed.url);if(old&&old.expires>now)return old.promise;
  for(const [id,v] of users)if(v.until<=now)users.delete(id);
  if(hour.until<=now)hour={until:now+3600000,count:0};
  const counter=users.get(memberId)??{until:now+60000,count:0};
  if(hour.count>=200||counter.count>=12||(!users.has(memberId)&&users.size>=512))return null;
  hour.count++;counter.count++;users.set(memberId,counter);
  if(cache.size>=256)cache.delete(cache.keys().next().value!);
  const entry:Cached={expires:now+60000,promise:resolveTikTokShare(parsed.url)};
  cache.set(parsed.url,entry);
  const result=await entry.promise;
  const ttl=result?300000:30000;entry.expires=Date.now()+ttl;
  setTimeout(()=>{if(cache.get(parsed.url)===entry)cache.delete(parsed.url);},ttl).unref();
  return result;
}
