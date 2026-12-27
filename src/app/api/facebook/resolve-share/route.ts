import { requireUser,isResponse } from "@/lib/guard";
import { assertCsrf,error,json,readJson } from "@/lib/http";
import { parseSocialVideo } from "@/lib/social-video";

export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(request:Request){
  const csrf=assertCsrf(request);if(csrf)return error(csrf,403);
  const session=await requireUser(request);if(isResponse(session))return session;
  const body=await readJson(request);
  const candidate=typeof body?.url==="string"&&body.url.length<300?parseSocialVideo(body.url):null;
  if(!candidate?.short||candidate.provider!=="Facebook")return error("Invalid Facebook share link.",400);
  // Public profiles can be linked to opaque provider share URLs. Old app
  // versions may still have a previously loaded post; fail closed without
  // contacting the provider until an explicit author link-cleaning flow ships.
  return json({url:null});
}
