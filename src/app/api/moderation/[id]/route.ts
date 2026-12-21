import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { cleanText } from "@/lib/text";
import { parseAdminHandles } from "@/lib/admin";

const ACTIONS = new Set(["remove", "hide", "warn", "suspend", "dismiss", "review"]);

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true, reportReviewer: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const body = await readJson(request);
  const action = typeof body?.action === "string" ? body.action : "";
  const note = cleanText(body?.note, 500);
  if (!ACTIONS.has(action)) return error("Unknown moderation action.", 400);
  if ((action === "dismiss" || action === "warn" || action === "suspend") && note.length < 4) {
    return error("Write a short reason for this action.", 400);
  }

  const report = await sqlOne<{
    id: string;
    target_post_id: string | null;
    target_user_id: string | null;
    status: string;
  }>("select id, target_post_id, target_user_id, status from reports where id = $1", [id]);
  if (!report) return error("Report not found.", 404);
  if ((action === "hide" || action === "remove") && !report.target_post_id) return error("Choose an account action for this report.", 400);

  if (action === "review") {
    await sql("update reports set status = 'reviewing', moderator_id = $2 where id = $1", [id, session.user.id]);
    return json({ ok: true });
  }

  if (action === "hide" && report.target_post_id) {
    await sql("update posts set hidden = true where id = $1", [report.target_post_id]);
  }
  if (action === "remove" && report.target_post_id) {
    await sql("update posts set removed = true, giphy_id = null, hidden = true where id = $1", [report.target_post_id]);
  }
  if (action === "warn" && report.target_user_id) {
    await sql("update users set warning_note = $2 where id = $1", [report.target_user_id, note]);
  }
  if (action === "suspend" && report.target_user_id) {
    const target = await sqlOne<{ handle: string }>("select handle from users where id = $1", [report.target_user_id]);
    if (target && parseAdminHandles().includes(target.handle.toLowerCase())) {
      return error("Configured owners cannot be suspended from the moderation queue.", 403);
    }
    await sql("update users set suspended = true, warning_note = $2 where id = $1", [report.target_user_id, note]);
    await sql("update sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [report.target_user_id]);
  }

  const outcome =
    action === "remove"
      ? "Post removed"
      : action === "hide"
        ? "Post hidden"
        : action === "warn"
          ? "User warned"
          : action === "suspend"
            ? "Account suspended"
            : "Dismissed";

  await sql(
    `update reports
     set status = $2, outcome = $3, moderator_note = $4, moderator_id = $5, resolved_at = now()
     where id = $1`,
    [id, action === "dismiss" ? "dismissed" : "resolved", outcome, note || outcome, session.user.id],
  );
  return json({ ok: true, outcome });
}
