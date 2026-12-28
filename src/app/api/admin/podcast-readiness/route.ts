import { requireUser,isResponse } from "@/lib/guard";
import { json,error,readJson } from "@/lib/http";
import { configuredDataDir } from "@/lib/data-dir";
import { podcastReadiness } from "@/lib/podcast-input";
import { remotePodcastConfigured,remotePodcastSelected } from "@/lib/podcast-worker-client";
import { drainRemotePodcastPurges } from "@/lib/podcast-remote-lifecycle";
import { hitRateLimit } from "@/lib/rate-limit";
import { sqlOne } from "@/lib/db";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const session=await requireUser(request,{admin:true});if(isResponse(session))return session;
 const pending=await sqlOne<{count:number}>("select count(*)::int as count from podcast_remote_purges where state='pending'");
 return json({enabled:process.env.GIVER_PODCASTS_ENABLED==="1",...(await podcastReadiness(configuredDataDir())),remoteSelected:remotePodcastSelected(),remoteConfigured:remotePodcastConfigured(),pendingRemotePurges:pending?.count??0});
}
export async function POST(request:Request){
 const session=await requireUser(request,{admin:true,mutate:true});if(isResponse(session))return session;
 const body=await readJson(request);
 if(!body||body.action!=="retry_remote_purges"||body.confirmed!==true)return error("Explicit confirmation required.",400);
 if(await hitRateLimit(`podcast-purge-retry:${session.user.id}`,4,60000))return error("Try again shortly.",429);
 if(!remotePodcastConfigured())return error("Remote deletion transport is unavailable. Pending requests are retained.",503);
 return json(await drainRemotePodcastPurges());
}
