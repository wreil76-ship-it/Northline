import { requireUser, isResponse } from "@/lib/guard";
import { json } from "@/lib/http";
import { youtubeEmbedsEnabled } from "@/lib/youtube-eligibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  return json({ enabled: youtubeEmbedsEnabled(session.user.id) });
}
