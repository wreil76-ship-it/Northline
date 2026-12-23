import { createPasswordSession, publicUser, sessionResponse, type SessionUser } from "@/lib/auth";
import { hashPassword, newToken } from "@/lib/crypto";
import { sqlOne, withTransaction } from "@/lib/db";
import { lockFounderState, claimFounderSlot } from "@/lib/founder-badges";
import { parseAdminHandles } from "@/lib/admin";
import { error, readJson } from "@/lib/http";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";
import { generateRecoveryCodes, hashRecoveryCodes, insertRecoveryCodes } from "@/lib/recovery";
import { cleanText, isValidEmail, isValidHandle, normalizeHandle, passwordProblem } from "@/lib/text";
import { cleanLocation, isValidLocation } from "@/lib/location";
import { applySignupBrowserCookie, browserLinkedToSuspension, linkSignupBrowser, signupBrowserToken } from "@/lib/signup-safety";
import { assertSameOrigin } from "@/lib/http";
import { agePolicyEnabled, parseAgeDeclaration } from "@/lib/age-policy";

const COLORS = ["#8c3a45", "#2f6f62", "#3a4f8c", "#8a5a2b", "#2c6a7a", "#6a3d6e", "#3d4f6f"];

export async function POST(request: Request) {
  const originError = assertSameOrigin(request);
  if (originError) return error(originError, 403);
  if (!agePolicyEnabled() && await sqlOne("select 1 from youth_policy_latch"))
    return error("New registrations are paused while age eligibility is unavailable.", 503);
  if (await hitRateLimit(`signup:${clientIp(request)}`, 8, 60_000)) {
    return error("Too many sign-up attempts. Try again shortly.", 429);
  }
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);

  const declaration = agePolicyEnabled() ? parseAgeDeclaration(body.birthDate) : null;
  if (agePolicyEnabled() && !declaration) return error("Enter a valid birth date.", 422);
  if (declaration?.band === "ineligible") return error("You are not eligible to create an account.", 403);
  const teen = declaration?.band === "teen";
  const handle = normalizeHandle(body.handle);
  const displayName = cleanText(body.displayName, 50);
  const email = cleanText(body.email, 120).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  const province = teen ? "" : cleanLocation(body.location ?? body.province);

  if (!isValidHandle(handle)) return error("Handles use 3–20 letters, numbers, dots, or underscores.", 400);
  if (displayName.length < 2) return error("Enter a display name.", 400);
  if (!isValidEmail(email)) return error("Enter a valid email.", 400);
  const pw = passwordProblem(password);
  if (pw) return error(pw, 400);
  if (province && !isValidLocation(province)) return error("Use a short city, region, or country name.", 400);

  const recoveryCodes = generateRecoveryCodes();
  const recoveryHashes = await hashRecoveryCodes(recoveryCodes);
  const passwordHash = await hashPassword(password);

  const existingBrowserToken = signupBrowserToken(request);
  const browserToken = existingBrowserToken ?? newToken();
  try {
    const user = await withTransaction(async (query) => {
      // A configured owner handle must never be allocated by public signup,
      // even if its original account was deleted or the handle was never registered.
      // Match the normal duplicate response; do not expose the owner allowlist.
      const taken = await query("select 1 from users where handle = $1 or email = $2", [handle, email]);
      if (taken.length > 0 || parseAdminHandles().includes(handle)) return "taken" as const;
      if (await browserLinkedToSuspension(query, existingBrowserToken)) return "restricted" as const;
      const founderState = await lockFounderState(query);
      const founderBadge = await claimFounderSlot(query, founderState);
      const rows = await query<SessionUser>(
        `insert into users (handle, display_name, email, password_hash, province, avatar_color, founder_badge, created_at,
           age_band, adult_eligible_on, visibility, hide_follow_lists, search_indexable, mention_policy, reply_policy, dm_policy)
         values ($1, $2, $3, $4, $5, $6, $7, clock_timestamp(), $8, $9::date,
           case when $10 then 'approved' else 'public' end, $10, not $10,
           case when $10 then 'following' else 'everyone' end,
           case when $10 then 'following' else 'everyone' end,
           case when $10 then 'off' else 'following' end)
         returning id, handle, display_name, email, bio, province, role, avatar_color, avatar_id, visibility,
           hide_follow_lists, search_indexable, mention_policy, reply_policy, dm_policy, suspended, warning_note, created_at,
           founder_badge, age_band, adult_eligible_on::text as adult_eligible_on`,
        [handle, displayName, email, passwordHash, province || null, COLORS[Math.floor(Math.random() * COLORS.length)], founderBadge,
          declaration?.band ?? "unknown", declaration?.adultEligibleOn ?? null, teen],
      );
      const created = rows[0];
      if (!created) throw new Error("Account insert did not return a member.");
      if (declaration) await query("insert into youth_policy_latch (id) values (1) on conflict do nothing");
      await insertRecoveryCodes(created.id, recoveryHashes, query);
      await linkSignupBrowser(query, created.id, browserToken);
      return created;
    });
    if (user === "taken") return error("That handle or email is already in use.", 409);
    if (user === "restricted") return error("New accounts can’t be created from this browser right now.", 403);
    if (!user) return error("Could not create the account.", 500);

    const token = await createPasswordSession(user.id, passwordHash, request.headers.get("user-agent") ?? "");
    if (!token) return error("Your account was created. Sign in to continue.", 409);
    const response = sessionResponse({ user: publicUser(user), recoveryCodes }, token, newToken(), request);
    applySignupBrowserCookie(response, browserToken, request);
    return response;
  } catch {
    return error("Could not create the account.", 500);
  }
}
