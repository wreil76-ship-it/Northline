import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { createPost } from "@/lib/social";
import { scheduleNativePush } from "@/lib/native-push";
import { cleanText } from "@/lib/text";

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit(`post:${session.user.id}`, 20, 60_000)) {
    return error("You are posting too quickly. Pause for a moment.", 429);
  }
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);
  const replyControl =
    body.replyControl === "following" || body.replyControl === "mentioned" || body.replyControl === "everyone"
      ? body.replyControl
      : session.user.reply_policy;
  const result = await createPost({
    author: session.user,
    body: cleanText(body.body, 2000),
    replyToId: typeof body.replyToId === "string" ? body.replyToId : null,
    quoteOfId: typeof body.quoteOfId === "string" ? body.quoteOfId : null,
    replyControl,
    mediaId: typeof body.mediaId === "string" ? body.mediaId : null,
    giphyId: body.giphyId,
    confirmPii: body.confirmPii === true,
  });
  if (result.error) return json({ error: result.error, piiFlags: result.piiFlags ?? [] }, result.status);
  if (result.post?.replyToId) scheduleNativePush({ kind: "reply", id: result.post.id });
  return json({ post: result.post }, 201);
}
