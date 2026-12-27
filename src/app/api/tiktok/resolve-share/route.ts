import { requireUser,isResponse } from "@/lib/guard";
import { assertCsrf,error,json,readJson } from "@/lib/http";
import { parseSocialVideo } from "@/lib/social-video";
import { lookupTikTokShare } from "@/lib/tiktok-share";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(request:Request){
  const csrf=assertCsrf(request);if(csrf)return error(csrf,403);
  const session=await requireUser(request);if(isResponse(session))return session;
  const body=await readJson(request);
  const candidate=typeof body?.url==="string"&&body.url.length<300?parseSocialVideo(body.url):null;
  if(!candidate?.short||candidate.provider!=="TikTok")return error("Invalid TikTok share link.",400);
  const resolved=await lookupTikTokShare(session.user.id,candidate.url);
  const current=await requireUser(request);
  if(isResponse(current)||current.user.id!==session.user.id)return json({url:null});
  return json({url:resolved?.url??null});
}
