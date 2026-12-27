import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { cleanLocation, isValidLocation } from "@/lib/location";
import { getFeedPage } from "@/lib/social";
import { cursorScope,decodeScrollCursor,encodeScrollCursor,CURSOR_REFRESH_ERROR } from "@/lib/scroll-cursor";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const url = new URL(request.url);
  const tab = url.searchParams.get("tab") === "following" ? "following" : "latest";
  const location = cleanLocation(url.searchParams.get("location") ?? url.searchParams.get("province") ?? "");
  if (location && location !== "ALL" && !isValidLocation(location)) return error("Unknown location filter.", 400);
  const canadaOnly = url.searchParams.get("scope") === "canada";
  // Distinguish the reserved ALL sentinel from a literal lower-case location.
  const scope=cursorScope(session,["home",tab,location&&location!=="ALL"?"location:"+location.toLowerCase():"anywhere",canadaOnly?"canada":"all"]);
  const value=url.searchParams.get("cursor");
  const position=value===null?null:decodeScrollCursor(scope,value);
  if(value!==null&&!position)return error(CURSOR_REFRESH_ERROR,400);
  const {posts,next}=await getFeedPage({viewer:session.user,tab,province:location||"ALL",canadaOnly},position);
  return json({posts,nextCursor:next?encodeScrollCursor(scope,next):null});
}
