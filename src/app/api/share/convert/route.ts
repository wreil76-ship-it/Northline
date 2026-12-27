// Compose-time only, individual explicit consent. Render-time resolvers remain disabled.
import {isResponse,requireUser} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {rateLimitRetryAfter} from "@/lib/rate-limit";
import {privateShareCandidate,validConvertedUrl,CONVERSION_FAILURE} from "@/lib/share-conversion";
import {resolveFacebookShare} from "@/lib/facebook-share";
import {resolveTikTokShare} from "@/lib/tiktok-share";
export const runtime="nodejs";
export async function POST(request:Request){
  const session=await requireUser(request,{mutate:true});
  if(isResponse(session))return session;
  const body=await readJson(request);
  if(!body||body.consent!==true||typeof body.url!=="string")return error("Explicit consent to convert this sharing link is required.",400);
  const candidate=privateShareCandidate(body.url);
  if(!candidate)return error(CONVERSION_FAILURE,400);
  // Atomic temporary counters contain only account ID/action, never shared URL.
  const retryAfter=await rateLimitRetryAfter([
    {bucket:"share-convert:"+session.user.id,limit:8,windowMs:60_000},
    {bucket:"share-convert:"+session.user.id+":hour",limit:40,windowMs:3_600_000},
    {bucket:"share-convert:all",limit:200,windowMs:3_600_000}
  ]);
  if(retryAfter!==null)return json({error:"Too many link conversions. Try again shortly."},429,{"Retry-After":String(retryAfter),"Cache-Control":"no-store"});
  // No shared-cache, logs, persistence, raw input echo or returned provider HTML.
  const converted=await(candidate.provider==="Facebook"?resolveFacebookShare(candidate.url):resolveTikTokShare(candidate.url));
  const url=converted?validConvertedUrl(converted.url,candidate.provider):null;
  return json({url},200,{"Cache-Control":"no-store"});
}
