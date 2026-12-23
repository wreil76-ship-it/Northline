import {requireUser,isResponse} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {hitRateLimit} from "@/lib/rate-limit";
import {withTransaction} from "@/lib/db";
import {isAdminUser} from "@/lib/admin";
import {PilotError,pilotAction,pilotStatus} from "@/lib/live-pilot-core";
import {pilotMode,loopbackRequest} from "@/lib/live-pilot-mode";
import {tokenProvider} from "@/lib/live-pilot-provider";
import {newLiveKitRoomName} from "@/lib/livekit-build-control";
export const runtime="nodejs";
export const dynamic="force-dynamic";
function configured(request:Request){const m=pilotMode();return m==="mock"&&!loopbackRequest(request)?null:m;}
export async function GET(request:Request){
 const s=await requireUser(request);if(isResponse(s))return s;
 const mode=configured(request);if(!mode)return json({available:false});
 try{
  const owner=await isAdminUser(s.user);
  return json({...await pilotStatus(withTransaction,{userId:s.user.id,sessionId:s.sessionId,owner,staff:owner||s.user.role==="moderator"}),mode});
 }catch(e){return e instanceof PilotError?error(e.message,e.status):error("Pilot unavailable.",503);}
}
export async function POST(request:Request){
 const s=await requireUser(request,{mutate:true});if(isResponse(s))return s;
 const mode=configured(request);if(!mode)return error("Live pilot not available.",503);
 const b=await readJson(request);if(!b)return error("Invalid action.",400);
 try{
  const owner=await isAdminUser(s.user),staff=owner||s.user.role==="moderator";
  const emergency=staff&&(b.action==="emergency"||b.action==="stop"||b.action==="revoke");
  if(!emergency && await hitRateLimit(`live-pilot:${s.user.id}`,30,60_000))return error("Try again shortly.",429);
  return json(await pilotAction(withTransaction,{userId:s.user.id,sessionId:s.sessionId,owner,staff},b,tokenProvider(mode),newLiveKitRoomName));
 }catch(e){return e instanceof PilotError?error(e.message,e.status):error("Pilot unavailable.",503);}
}
