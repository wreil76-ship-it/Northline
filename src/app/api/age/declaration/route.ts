import { agePolicyEnabled, ownAgePolicy, parseAgeDeclaration } from "@/lib/age-policy";
import { getSession } from "@/lib/auth";
import { withTransaction } from "@/lib/db";
import { assertCsrf, error, json, readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
export async function POST(request: Request) {
  const csrfError = assertCsrf(request);
  if (csrfError) return error(csrfError, 403);
  if (!agePolicyEnabled()) return error("Age eligibility is not enabled.", 404);
  const session = await getSession(request);
  if (!session) return error("Sign in to continue.", 401);
  if (await hitRateLimit("age-declaration:" + session.user.id, 3, 24 * 60 * 60_000)) return error("Too many attempts. Contact support if you need help.", 429);
  const body = await readJson(request);
  const declaration = parseAgeDeclaration(body?.birthDate);
  if (!declaration) return error("Enter a valid birth date.", 422);
  const result = await withTransaction(async query => {
    // Serialize changes across concurrent devices. No immediate retry for an
    // adult feed after a user declares that they are a teenager.
    const [user] = await query<{ age_band: "unknown" | "teen" | "adult" | "ineligible"; adult_eligible_on: string | null }>(
      "select age_band, adult_eligible_on::text as adult_eligible_on from users where id = $1 for update", [session.user.id]);
    if (!user || !ownAgePolicy(user).canRedeclare) return null;
    if (user.age_band === "teen" && declaration.band !== "adult") return null;
    const restricted = declaration.band !== "adult";
    await query(`update users set age_band = $2, adult_eligible_on = $3::date,
      visibility = case when $4 then 'approved' else visibility end,
      hide_follow_lists = case when $4 then true else hide_follow_lists end,
      search_indexable = case when $4 then false else search_indexable end,
      dm_policy = case when $4 then 'off' else dm_policy end,
      mention_policy = case when $4 then 'following' else mention_policy end,
      reply_policy = case when $4 then 'following' else reply_policy end
      where id = $1`,
      [session.user.id, declaration.band, declaration.adultEligibleOn, restricted]);
    await query("insert into youth_policy_latch (id) values (1) on conflict do nothing");
    if (restricted) {
      await query("delete from native_push_devices where session_id in (select id from sessions where user_id = $1)", [session.user.id]);
      await query("delete from youth_safe_posts where approved_by = $1 or post_id in (select id from posts where author_id = $1)", [session.user.id]);
    }
    return ownAgePolicy({ age_band: declaration.band, adult_eligible_on: declaration.adultEligibleOn });
  });
  if (!result) return error("This age declaration cannot be changed here. Contact support for assistance.", 409);
  return json({ agePolicy: result });
}
