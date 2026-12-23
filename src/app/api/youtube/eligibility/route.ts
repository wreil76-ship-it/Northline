import { requireUser, isResponse } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { denied, resolveYouTubeEligibility, validVideoID } from "@/lib/youtube-eligibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return error("Cross-site request blocked.", 403);
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const query = new URL(request.url).searchParams;
  const id = query.get("id");
  if (!validVideoID(id) || Array.from(query).length !== 1) return error("Invalid YouTube video.", 400);
  const result = await resolveYouTubeEligibility(session.user.id, id);
  // Re-check session following potentially slow lookup. No approval after revocation.
  if (result.permitted) {
    const current = await requireUser(request);
    if (isResponse(current) || current.user.id !== session.user.id) return json(denied(id));
  }
  return json(result);
}
