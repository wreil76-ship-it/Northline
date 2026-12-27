import {isResponse,requireUser} from "@/lib/guard";
import {error,json,readJson} from "@/lib/http";
import {getCabin} from "@/lib/cabins";
import {hashToken} from "@/lib/crypto";
import {JukeboxPresence,validPresenceInput} from "@/lib/jukebox-presence";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const presence=new JukeboxPresence();
// Expired digests disappear even if nobody visits the room.
setInterval(()=>presence.sweep(),30_000).unref();
export async function POST(request:Request){
  const session=await requireUser(request,{mutate:true});
  if(isResponse(session))return session;
  const input=await readJson(request);
  if(!validPresenceInput(input))return error("Invalid Jukebox presence request.",400);
  const cabin=await getCabin(session.user.id,"music");
  if(!cabin)return error("The Jukebox is not available.",503);
  // Same eligibility/visibility scope as GET /api/jukebox; visitors can read
  // the public Music Cabin before joining, so presence includes those viewers.
  const activeCount=presence.update(hashToken(session.user.id),input.tabId,input.sequence,input.action);
  return json({activeCount});
}
