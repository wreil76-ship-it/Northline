import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { cleanLocation, isValidLocation } from "@/lib/location";
import { getFeed } from "@/lib/social";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const url = new URL(request.url);
  const tab = url.searchParams.get("tab") === "following" ? "following" : "latest";
  const location = cleanLocation(url.searchParams.get("location") ?? url.searchParams.get("province") ?? "");
  if (location && location !== "ALL" && !isValidLocation(location)) return error("Unknown location filter.", 400);
  const canadaOnly = url.searchParams.get("scope") === "canada";
  const crewReplies = url.searchParams.get("replies") === "crew";
  const posts = await getFeed({ viewer: session.user, tab, province: location || "ALL", canadaOnly, crewReplies });
  return json({ posts });
}
