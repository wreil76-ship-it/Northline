import {requireUser,isResponse} from "@/lib/guard";
import {error,json} from "@/lib/http";
import {getCabin} from "@/lib/cabins";
import {rateLimitRetryAfter} from "@/lib/rate-limit";
import {encodeListeningAudio,ListeningAudioError} from "@/lib/listening-audio";
import {metadata,saveListeningTrack,listeningEnabled,RoomError} from "@/lib/listening-room";
export const runtime="nodejs";
const locks=globalThis as typeof globalThis & {giverListeningEncodeBusy?:boolean;giverVideoBusy?:boolean};
export async function POST(request:Request){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
 if(!listeningEnabled())return error("The listening room is not open yet.",503);
 if(session.user.visibility!=="public"||!(await getCabin(session.user.id,"music"))?.joined)return error("Join Music Cabin with a public profile before submitting music.",403);
 if(locks.giverListeningEncodeBusy||locks.giverVideoBusy)return error("Another clip is processing. Try again shortly.",503);
 locks.giverListeningEncodeBusy=true;
 try{
  const meta=metadata(request);
  if(await rateLimitRetryAfter([{bucket:"listen-upload:"+session.user.id,limit:2,windowMs:3600000},{bucket:"listen-upload:global",limit:12,windowMs:3600000}]))return error("Upload limit reached. Try again later.",429);
  const encoded=await encodeListeningAudio(request);
  const id=await saveListeningTrack(session.user,meta,encoded);
  return json({id,status:"pending",durationMs:encoded.durationMs},201);
 }catch(err){return err instanceof ListeningAudioError||err instanceof RoomError?error(err.message,err.status):error("Could not save the track.",503)}
 finally{locks.giverListeningEncodeBusy=false;}
}
