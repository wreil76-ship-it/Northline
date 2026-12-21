import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { recordPostView } from "@/lib/social";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return error("Post not found.", 404);
  if (await hitRateLimit("post-view:" + session.user.id, 180, 60_000)) return error("Too many requests.", 429);
  const viewCount = await recordPostView(session.user.id, id);
  return viewCount === null ? error("Post not found.", 404) : json({ viewCount });
}
