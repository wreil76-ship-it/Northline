import { agePolicyEnabled, ownAgePolicy } from "@/lib/age-policy";
import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { youthFeed } from "@/lib/youth-feed";
import { REPORT_CATEGORY_VALUES } from "@/lib/report-categories";
import { hitRateLimit } from "@/lib/rate-limit";
import { sql, withTransaction } from "@/lib/db";

export async function GET(request: Request) {
  if (!agePolicyEnabled()) return error("Unavailable.", 404);
  const session = await requireUser(request, { youthFeed: true });
  if (isResponse(session)) return session;
  if (ownAgePolicy(session.user).access !== "teen") return error("Unavailable.", 404);
  const reports = await sql(`select id, category, status, outcome, created_at from reports
      where reporter_id=$1 and details=\'Reported from reviewed youth feed\' order by created_at desc limit 50`, [session.user.id]);
  return json({ reports });
}
export async function POST(request: Request) {
  if (!agePolicyEnabled()) return error("Unavailable.", 404);
  const session = await requireUser(request, { youthFeed: true, mutate: true });
  if (isResponse(session)) return session;
  if (ownAgePolicy(session.user).access !== "teen") return error("Unavailable.", 404);
  if (await hitRateLimit("youth-report:" + session.user.id, 10, 60_000)) return error("Too many requests. Try later.", 429);
  const body = await readJson(request);
  if (typeof body?.id !== "string" || typeof body.action !== "string" || !["report", "hide"].includes(body.action)) return error("Choose a post and action.", 400);
  if (body.action === "report" && (typeof body.category !== "string" || !REPORT_CATEGORY_VALUES.has(body.category))) return error("Choose the report reason.", 400);
  // No ordinary post lookup: validate that the exact post was eligible for the
  // current viewer's moderated feed before accepting a target.
  if (!(await youthFeed(session.user.id)).some(post => post.id === body.id)) return error("Post unavailable.", 404);
  const handled = await withTransaction(async q => {
    const [post] = await q<{ author_id: string }>(
      "select author_id from posts where id=$1 and exists (select 1 from youth_safe_posts where post_id=$1)", [body.id]);
    if (!post) return false;
    if (body.action === "hide") {
      await q("insert into mutes (muter_id, muted_id) values ($1,$2) on conflict do nothing", [session.user.id, post.author_id]);
    } else {
      // Keep the report private to staff; a teen is not required to retype
      // graphic material or supply private personal details.
      await q(`insert into reports (reporter_id, target_type, target_post_id, target_user_id, category, details)
        values ($1,'post',$2,$3,$4,'Reported from reviewed youth feed')`,
        [session.user.id, body.id, post.author_id, body.category]);
      // Immediately remove the challenged content from this feed pending review.
      await q("delete from youth_safe_posts where post_id=$1", [body.id]);
    }
    return true;
  });
  return handled ? json({ ok: true }) : error("Post unavailable.", 404);
}
