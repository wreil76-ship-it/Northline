import {requireUser,isResponse} from "@/lib/guard";
import {error} from "@/lib/http";
import {audioLength,readAudio,trackIdValid,listeningEnabled,RoomError} from "@/lib/listening-room";
import {mediaRange} from "@/lib/media-range";
import {hitRateLimit} from "@/lib/rate-limit";
export const runtime="nodejs";
type Context={params:Promise<{id:string}>};
async function handle(request:Request,context:Context,head:boolean){
 const session=await requireUser(request);if(isResponse(session))return session;
 if(!listeningEnabled())return error("The room is not open.",503);
 const{id}=await context.params;
 if(!trackIdValid(id))return error("Track unavailable.",404);
 const review=new URL(request.url).searchParams.get("review")==="1";
 if(await hitRateLimit("listen-audio:"+session.user.id,90,60000))return error("Too many playback requests.",429);
 const info=await audioLength(session.user,id,review);const length=Number(info?.length??0);
 if(!length)return error("Track unavailable.",404);
 const headers:Record<string,string>={"Cache-Control":"private, no-store, no-transform","Content-Type":"audio/mpeg","X-Content-Type-Options":"nosniff","Accept-Ranges":"bytes"};
 const range=head?null:mediaRange(request.headers.get("range"),length);
 if(range==="invalid")return new Response(null,{status:416,headers:{...headers,"Content-Range":"bytes */"+length}});
 const start=range?.start??0,end=range?.end??length-1,count=end-start+1;
 headers["Content-Length"]=String(count);if(range)headers["Content-Range"]="bytes "+start+"-"+end+"/"+length;
 if(head)return new Response(null,{status:200,headers});
 try{
  const data=await readAudio(session.user,id,review,start,count);
  if(!data)return error("Track unavailable.",404);
  return new Response(new Uint8Array(data).buffer,{status:range?206:200,headers});
 }catch(err){return err instanceof RoomError?error(err.message,err.status):error("Playback temporarily unavailable.",503)}
}
export function GET(request:Request,context:Context){return handle(request,context,false)}
export function HEAD(request:Request,context:Context){return handle(request,context,true)}
