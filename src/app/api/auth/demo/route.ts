import { createSession, publicUser, sessionResponse, type SessionUser } from "@/lib/auth";
import { newToken } from "@/lib/crypto";
import { sqlOne } from "@/lib/db";
import { assertSameOrigin, error, readJson } from "@/lib/http";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  const originError = assertSameOrigin(request);
  if (originError) return error(originError, 403);
  if (await hitRateLimit(`demo:${clientIp(request)}`, 20, 60_000)) {
    return error("Too many demo sign-ins. Try again shortly.", 429);
  }
  const body = await readJson(request);
  const role = body?.role === "moderator" ? "moderator" : "user";
  const handle = role === "moderator" ? "moderator" : "demo";
  const user = await sqlOne<SessionUser>(
    `select id, handle, display_name, email, bio, province, role, avatar_color, visibility,
            hide_follow_lists, search_indexable, mention_policy, reply_policy, suspended, warning_note, created_at
     from users where handle = $1`,
    [handle],
  );
  if (!user || user.suspended) return error("Demo account is unavailable.", 503);
  const token = await createSession(user.id, request.headers.get("user-agent") ?? "");
  return sessionResponse({ user: publicUser(user) }, token, newToken());
}
