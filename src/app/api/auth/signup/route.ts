import { createSession, publicUser, sessionResponse, type SessionUser } from "@/lib/auth";
import { hashPassword } from "@/lib/crypto";
import { sqlOne } from "@/lib/db";
import { error, readJson } from "@/lib/http";
import { newToken } from "@/lib/crypto";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";
import { cleanText, isValidEmail, isValidHandle, normalizeHandle, passwordProblem } from "@/lib/text";
import { cleanLocation, isValidLocation } from "@/lib/location";
import { assertSameOrigin } from "@/lib/http";

const COLORS = ["#8c3a45", "#2f6f62", "#3a4f8c", "#8a5a2b", "#2c6a7a", "#6a3d6e", "#3d4f6f"];

export async function POST(request: Request) {
  const originError = assertSameOrigin(request);
  if (originError) return error(originError, 403);
  if (await hitRateLimit(`signup:${clientIp(request)}`, 8, 60_000)) {
    return error("Too many sign-up attempts. Try again shortly.", 429);
  }
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);

  const handle = normalizeHandle(body.handle);
  const displayName = cleanText(body.displayName, 50);
  const email = cleanText(body.email, 120).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  const province = cleanLocation(body.location ?? body.province);

  if (!isValidHandle(handle)) return error("Handles use 3–20 letters, numbers, dots, or underscores.", 400);
  if (displayName.length < 2) return error("Enter a display name.", 400);
  if (!isValidEmail(email)) return error("Enter a valid email.", 400);
  const pw = passwordProblem(password);
  if (pw) return error(pw, 400);
  if (province && !isValidLocation(province)) return error("Use a short city, region, or country name.", 400);

  const taken = await sqlOne("select 1 from users where handle = $1 or email = $2", [handle, email]);
  if (taken) return error("That handle or email is already in use.", 409);

  const user = await sqlOne<SessionUser>(
    `insert into users (handle, display_name, email, password_hash, province, avatar_color)
     values ($1, $2, $3, $4, $5, $6)
     returning id, handle, display_name, email, bio, province, role, avatar_color, visibility,
       hide_follow_lists, search_indexable, mention_policy, reply_policy, suspended, warning_note, created_at`,
    [handle, displayName, email, await hashPassword(password), province || null, COLORS[Math.floor(Math.random() * COLORS.length)]],
  );
  if (!user) return error("Could not create the account.", 500);

  const token = await createSession(user.id, request.headers.get("user-agent") ?? "");
  return sessionResponse({ user: publicUser(user) }, token, newToken(), request);
}
