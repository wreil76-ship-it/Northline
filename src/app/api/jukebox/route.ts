import { isResponse,requireUser } from "@/lib/guard";
import { error,json,readJson } from "@/lib/http";
import { getCabin } from "@/lib/cabins";
import { createPost,getJukeboxTracks } from "@/lib/social";
import { parseJukeboxSubmission,jukeboxPostBody } from "@/lib/jukebox";
import { isNewAccount,socialRateResponse } from "@/lib/social-abuse";
import { publicationSafetyProblem } from "@/lib/publication-safety";
import { cleanText,extractMentions } from "@/lib/text";
import {protectPublicLinks,PUBLIC_LINK_WARNING} from "@/lib/public-link-privacy";
import { scheduleRadarPush } from "@/lib/native-push";

export async function GET(request:Request) {
  const session=await requireUser(request);
  if(isResponse(session))return session;
  const cabin=await getCabin(session.user.id,"music");
  if(!cabin)return error("The Jukebox is not available.",503);
  return json({cabin,tracks:await getJukeboxTracks(session.user),serverTime:new Date().toISOString()});
}

export async function POST(request:Request) {
  const session=await requireUser(request,{mutate:true});
  if(isResponse(session))return session;
  const limited=await socialRateResponse(session.user,"post");
  if(limited)return limited;
  const input=await readJson(request);
  if(input&&[cleanText(input.title,100),cleanText(input.artist,100),cleanText(input.comment,500),typeof input.link==="string"?input.link:""].some(part=>protectPublicLinks(part).blocked))return error(PUBLIC_LINK_WARNING,422);
  const track=input&&parseJukeboxSubmission(input);
  if(!track)return error("Enter a song, artist and a supported HTTPS track link.",400);
  const body=jukeboxPostBody(track);
  if(publicationSafetyProblem(body))return error("This submission appears to violate the safety rules.",422);
  if(extractMentions(body).length>(isNewAccount(session.user)?10:20))return error("Too many mentions.",400);
  const result=await createPost({author:session.user,body,cabinId:"music",jukebox:track,replyControl:session.user.reply_policy,confirmPii:false});
  if(result.error)return json({error:result.error,piiFlags:result.piiFlags??[]},result.status);
  if(result.post&&!result.post.hidden&&!result.post.removed)scheduleRadarPush(result.post.id);
  return json({post:result.post},201);
}
