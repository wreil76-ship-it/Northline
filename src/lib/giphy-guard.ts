import { isResponse, requireUser } from "./guard";
import { error } from "./http";
import { clientIp, hitRateLimit } from "./rate-limit";
import type { SessionRecord } from "./auth";
import type { NextResponse } from "next/server";

export async function requireGiphyUser(
  request: Request,
  opts: { mutate?: boolean; bucket: string; userLimit: number; ipLimit: number; windowMs?: number },
): Promise<SessionRecord | NextResponse> {
  const session = await requireUser(request, { mutate: opts.mutate });
  if (isResponse(session)) return session;
  const windowMs = opts.windowMs ?? 60_000;
  if (await hitRateLimit(`giphy:${opts.bucket}:user:${session.user.id}`, opts.userLimit, windowMs)) {
    return error("Too many GIF requests. Try again shortly.", 429);
  }
  if (await hitRateLimit(`giphy:${opts.bucket}:ip:${clientIp(request)}`, opts.ipLimit, windowMs)) {
    return error("Too many GIF requests. Try again shortly.", 429);
  }
  return session;
}
