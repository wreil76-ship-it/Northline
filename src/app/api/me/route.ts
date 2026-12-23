import { isAdminUser } from "@/lib/admin";
import { getSession, publicUser } from "@/lib/auth";
import { newToken } from "@/lib/crypto";
import { sql } from "@/lib/db";
import { applyCsrfCookie, CSRF_COOKIE, error, json, readCookie, readJson, assertCsrf } from "@/lib/http";
import { rememberSignupBrowser, signupBrowserToken } from "@/lib/signup-safety";
import { cleanText } from "@/lib/text";
import { cleanLocation, isValidLocation } from "@/lib/location";
import { ageRestricted } from "@/lib/age-policy";

export async function GET(request: Request) {
  const session = await getSession(request);
  let csrf = readCookie(request, CSRF_COOKIE);
  if (!csrf) csrf = newToken();
  const user = session
    ? { ...publicUser(session.user), isAdmin: await isAdminUser(session.user) }
    : null;
  const response = json({ user, csrf, photoGallery: true });
  applyCsrfCookie(response, csrf, request);
  if (session && !signupBrowserToken(request) && request.headers.get("sec-fetch-site") !== "cross-site") {
    await rememberSignupBrowser(response, request, session.user.id);
  }
  return response;
}

export async function PATCH(request: Request) {
  const csrfError = assertCsrf(request);
  if (csrfError) return error(csrfError, 403);
  const session = await getSession(request);
  if (!session) return error("Sign in to continue.", 401);
  if (ageRestricted(session.user)) return error("Profile changes are unavailable under your account’s safety settings.", 403);
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);

  const displayName = body.displayName !== undefined ? cleanText(body.displayName, 50) : session.user.display_name;
  const bio = body.bio !== undefined ? cleanText(body.bio, 160) : session.user.bio;
  const provinceRaw =
    body.location !== undefined || body.province !== undefined
      ? cleanLocation(body.location ?? body.province)
      : session.user.province;
  if (displayName.length < 2) return error("Enter a display name.", 400);
  if (provinceRaw && !isValidLocation(provinceRaw)) return error("Use a short city, region, or country name.", 400);

  const visibility = body.visibility === "approved" || body.visibility === "public" ? body.visibility : session.user.visibility;
  const mentionPolicy = policy(body.mentionPolicy) ?? session.user.mention_policy;
  const replyPolicy = policy(body.replyPolicy) ?? session.user.reply_policy;
  const hideFollowLists = typeof body.hideFollowLists === "boolean" ? body.hideFollowLists : session.user.hide_follow_lists;
  const searchIndexable = typeof body.searchIndexable === "boolean" ? body.searchIndexable : session.user.search_indexable;

  const dmPolicy = body.dmPolicy;
  if (dmPolicy !== undefined && dmPolicy !== "following" && dmPolicy !== "everyone" && dmPolicy !== "off") {
    return error("Choose who may send you messages.", 400);
  }
  await sql(
    `update users set display_name = $2, bio = $3, province = $4, visibility = $5,
       hide_follow_lists = $6, search_indexable = $7, mention_policy = $8, reply_policy = $9, dm_policy = coalesce($10::text, dm_policy)
     where id = $1`,
    [
      session.user.id,
      displayName,
      bio,
      provinceRaw || null,
      visibility,
      hideFollowLists,
      searchIndexable,
      mentionPolicy,
      replyPolicy,
      dmPolicy ?? null,
    ],
  );
  return json({ ok: true });
}

function policy(value: unknown): "everyone" | "following" | "mentioned" | null {
  if (value === "everyone" || value === "following" || value === "mentioned") return value;
  return null;
}
