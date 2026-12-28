import {authenticateWorkerCallback,isDirectWorkerScope} from "@/lib/podcast-worker-client";
import {authorizePodcastWorker} from "@/lib/podcasts";
import {authorizeDirectPodcast} from "@/lib/podcast-direct";
import {json} from "@/lib/http";
export const runtime="nodejs";
export async function POST(request:Request){
 const verified=await authenticateWorkerCallback(request);
 if(!verified)return json({allowed:false},404);
 try{
  if(isDirectWorkerScope(verified.scope))return json(await authorizeDirectPodcast(verified.scope,verified.nonce));
  return json({allowed:await authorizePodcastWorker(verified.scope,verified.nonce)});
 }catch{return json({allowed:false},503);}
}
