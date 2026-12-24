import {requireUser,isResponse} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {listeningEnabled,roomDetails,isRoomStaff,reviewListeningTrack,withdrawTrack,claimSeat,leaveSeat,trackIdValid,RoomError} from "@/lib/listening-room";
import {hitRateLimit} from "@/lib/rate-limit";
export const runtime="nodejs";
export async function GET(request:Request){
 const session=await requireUser(request);if(isResponse(session))return session;
 if(!listeningEnabled())return json({enabled:false});
 if(await hitRateLimit("listening-room-read:"+session.user.id,24,60000))return error("Slow down a little.",429);
 return json(await roomDetails(session.user));
}
export async function POST(request:Request){
 const session=await requireUser(request,{mutate:true});if(isResponse(session))return session;
 if(!listeningEnabled())return error("The listening room is not open yet.",503);
 const input=await readJson(request);
 if(!input)return error("Invalid request.",400);
 if(await hitRateLimit("listening-room-action:"+session.user.id,16,60000))return error("Try again shortly.",429);
 try{
  if(input.action==="listen"){await claimSeat(session.user);return json({ok:true})}
  if(input.action==="leave"){await leaveSeat(session.user);return json({ok:true})}
  if(!trackIdValid(input.id))return error("Track not found.",404);
  const staff=await isRoomStaff(session.user);
  if(input.action==="withdraw"){await withdrawTrack(session.user,input.id,staff);return json({ok:true})}
  if(input.action==="approve"||input.action==="reject"){
   if(!staff)return error("Moderator access required.",403);
   await reviewListeningTrack(session.user,input.id,input.action==="approve");return json({ok:true});
  }
  return error("Unknown action.",400);
 }catch(err){return err instanceof RoomError?error(err.message,err.status):error("The listening room is temporarily unavailable.",503)}
}
