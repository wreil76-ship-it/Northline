import type { SessionUser } from "./auth";
import { json } from "./http";
import { hashToken } from "./crypto";
import { rateLimitRetryAfter, type RateRule } from "./rate-limit";

export type SocialAction = "post" | "dm" | "follow" | "react";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function isNewAccount(user: Pick<SessionUser, "created_at">): boolean {
  const created = new Date(user.created_at).getTime();
  return !Number.isFinite(created) || Date.now() - created < DAY;
}

// Shared by native and web API routes. These are temporary action budgets,
// not a reputation score, shadow ban, or automated suspension. New members
// can still post, reply, message permitted recipients and follow people.
export function socialRateRules(user: Pick<SessionUser, "id" | "created_at">, action: SocialAction, target?: string): RateRule[] {
  const fresh = isNewAccount(user);
  const key = `${action}:${user.id}`;
  switch (action) {
    case "post":
      return [
        { bucket: key, limit: fresh ? 10 : 20, windowMs: MINUTE },
        { bucket: `${key}:hour`, limit: fresh ? 60 : 180, windowMs: HOUR },
      ];
    case "dm":
      return [
        { bucket: key, limit: fresh ? 12 : 20, windowMs: MINUTE },
        { bucket: `${key}:hour`, limit: fresh ? 100 : 240, windowMs: HOUR },
      ];
    case "follow":
      return [
        { bucket: key, limit: fresh ? 30 : 80, windowMs: 10 * MINUTE },
        { bucket: `${key}:hour`, limit: fresh ? 80 : 250, windowMs: HOUR },
        ...(target ? [{ bucket: `${key}:target:${hashToken(target)}`, limit: 4, windowMs: HOUR }] : []),
      ];
    case "react":
      return [
        { bucket: key, limit: fresh ? 35 : 75, windowMs: MINUTE },
        { bucket: `${key}:hour`, limit: fresh ? 350 : 750, windowMs: HOUR },
        ...(target ? [{ bucket: `${key}:target:${hashToken(target)}`, limit: 8, windowMs: MINUTE }] : []),
      ];
  }
}

const messages: Record<SocialAction, string> = {
  post: "You are posting too quickly. Pause for a moment.",
  dm: "Too many messages. Try again shortly.",
  follow: "You are following accounts too quickly. Try again later.",
  react: "Too many reactions or boosts. Try again shortly.",
};

export async function socialRateResponse(
  user: Pick<SessionUser, "id" | "created_at">,
  action: SocialAction,
  target?: string,
) {
  const retryAfter = await rateLimitRetryAfter(socialRateRules(user, action, target));
  return retryAfter === null ? null : json(
    { error: messages[action], retryAfter },
    429,
    { "Retry-After": String(retryAfter) },
  );
}
