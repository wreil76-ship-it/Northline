import {authenticateWorkerCallback} from "@/lib/podcast-worker-client";
import {authorizePodcastWorker} from "@/lib/podcasts";
import {json} from "@/lib/http";
export const runtime="nodejs";
export async function POST(request:Request){
 const verified=await authenticateWorkerCallback(request);
 if(!verified)return json({allowed:false},404);
 try{return json({allowed:await authorizePodcastWorker(verified.scope,verified.nonce)});}
 catch{return json({allowed:false},503);}
}
