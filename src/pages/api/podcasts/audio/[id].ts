import type {NextApiRequest,NextApiResponse} from "next";
import {getSession} from "@/lib/auth";
import {rateLimitRetryAfter} from "@/lib/rate-limit";
import {podcastAudio,podcastsEnabled,validPodcastRef,streamRemotePodcast} from "@/lib/podcasts";
export const config={api:{bodyParser:false,responseLimit:false}};
export default async function audio(request:NextApiRequest,response:NextApiResponse){
 response.setHeader("Cache-Control","private, no-store, no-transform");response.setHeader("X-Content-Type-Options","nosniff");response.setHeader("Cross-Origin-Resource-Policy","same-origin");response.setHeader("X-Robots-Tag","noindex, nofollow");
 if(request.method!=="GET"&&request.method!=="HEAD"){response.setHeader("Allow","GET, HEAD");return response.status(405).end();}
 const site=request.headers["sec-fetch-site"];if(site&&site!=="same-origin"&&site!=="none")return response.status(403).end();
 if(!podcastsEnabled())return response.status(404).end();
 const session=await getSession(new Request("http://localhost",{headers:{cookie:request.headers.cookie??""}}));if(!session)return response.status(401).end();if(session.user.age_band!=="adult")return response.status(403).end();
 const id=request.query.id,mode=request.query.mode??"ordinary",report=request.query.report??null;
 if(!validPodcastRef(id)||typeof mode!=="string"||!["ordinary","own","review","report"].includes(mode)||(mode==="report"&&!validPodcastRef(report))||(mode!=="report"&&report!==null)||Object.keys(request.query).some(k=>!["id","mode","report"].includes(k)))return response.status(404).end();
 const retry=await rateLimitRetryAfter([{bucket:`podcast-audio-requests:${session.user.id}`,limit:60,windowMs:60_000},{bucket:"podcast-audio-requests-global",limit:300,windowMs:60_000}]);if(retry!==null){response.setHeader("Retry-After",String(retry));return response.status(429).end();}
 const header=request.headers.range;if(Array.isArray(header))return response.status(416).end();
 const result=await podcastAudio(session.user.id,session.sessionId,id,header??null,request.method==="HEAD",mode as "ordinary"|"own"|"review"|"report",typeof report==="string"?report:null);
 if(result.status===416){response.setHeader("Content-Range",`bytes */${result.length}`);return response.status(416).end();}
 if(result.status!==200&&result.status!==206)return response.status(result.status).end();
 if(result.remote&&request.method!=="HEAD"){
  const controller=new AbortController();response.once("close",()=>controller.abort());
  const stream=streamRemotePodcast(result,controller.signal);
  try{
   const first=await stream.next();if(first.done||controller.signal.aborted)return response.status(404).end();
   response.setHeader("Content-Type","audio/mpeg");response.setHeader("Content-Disposition",'inline; filename="episode.mp3"');response.setHeader("Accept-Ranges","bytes");response.setHeader("Content-Length",result.count!);
   if(result.status===206)response.setHeader("Content-Range",`bytes ${result.start}-${result.end}/${result.length}`);
   response.status(result.status);
   const write=async(bytes:Buffer)=>{if(controller.signal.aborted||response.destroyed)throw new Error("Playback closed");if(!response.write(bytes))await new Promise<void>((resolve,reject)=>{const drain=()=>{cleanup();resolve();},close=()=>{cleanup();reject(new Error("Playback closed"));},cleanup=()=>{response.off("drain",drain);response.off("close",close);};response.once("drain",drain);response.once("close",close);});};
   await write(first.value);for await(const bytes of stream)await write(bytes);return response.end();
  }catch{if(response.headersSent)response.destroy();else response.status(404).end();return;}
  finally{controller.abort();await stream.return(undefined).catch(()=>undefined);}
 }
 response.setHeader("Content-Type","audio/mpeg");response.setHeader("Content-Disposition",'inline; filename="episode.mp3"');response.setHeader("Accept-Ranges","bytes");response.setHeader("Content-Length",result.count!);
 if(result.status===206)response.setHeader("Content-Range",`bytes ${result.start}-${result.end}/${result.length}`);
 return response.status(result.status).end(request.method==="HEAD"?undefined:result.bytes);
}
