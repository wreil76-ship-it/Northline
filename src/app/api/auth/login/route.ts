import { createPasswordSession, publicUser, sessionResponse, type SessionUser } from "@/lib/auth";
import { newToken, verifyPassword } from "@/lib/crypto";
import { sqlOne } from "@/lib/db";
import { assertSameOrigin, error, readJson } from "@/lib/http";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";
import { rememberSignupBrowser } from "@/lib/signup-safety";
import { cleanText } from "@/lib/text";

export async function POST(request: Request) {
  const originError = assertSameOrigin(request);
  if (originError) return error(originError, 403);
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);
  const login = cleanText(body.login, 120).toLowerCase();
  if (
    (await hitRateLimit(`login-ip:${clientIp(request)}`, 20, 60_000)) ||
    (await hitRateLimit(`login:${login || "unknown"}`, 10, 60_000))
  ) {
    return error("Too many sign-in attempts. Try again shortly.", 429);
  }
  const password = typeof body.password === "string" ? body.password : "";
  if (!login || !password) return error("Enter your handle or email and password.", 400);

  const user = await sqlOne<SessionUser & { password_hash: string }>(
    `select id, handle, display_name, email, bio, province, role, avatar_color, avatar_id, visibility,
            hide_follow_lists, search_indexable, mention_policy, reply_policy, suspended, warning_note,
            created_at, founder_badge, password_hash, age_band, adult_eligible_on::text as adult_eligible_on, exists (select 1 from youth_policy_latch) as age_gate_active
     from users where handle = $1 or email = $1`,
    [login],
  );
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return error("Those sign-in details did not match.", 401);
  }
  if (user.suspended) return error("This account is suspended.", 403);

  const token = await createPasswordSession(user.id, user.password_hash, request.headers.get("user-agent") ?? "");
  if (!token) return error("Those sign-in details did not match.", 401);
  const { password_hash: _, ...safe } = user;
  const response = sessionResponse({ user: publicUser(safe) }, token, newToken(), request);
  await rememberSignupBrowser(response, request, user.id);
  return response;
}
