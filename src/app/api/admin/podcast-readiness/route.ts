import { requireUser,isResponse } from "@/lib/guard";
import { json } from "@/lib/http";
import { configuredDataDir } from "@/lib/data-dir";
import { podcastReadiness } from "@/lib/podcast-input";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const session=await requireUser(request,{admin:true});if(isResponse(session))return session;
 return json({enabled:process.env.GIVER_PODCASTS_ENABLED==="1",...(await podcastReadiness(configuredDataDir()))});
}
