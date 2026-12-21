import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { json } from "@/lib/http";

export async function GET(request: Request) {
  const session = await requireUser(request, { reportReviewer: true });
  if (isResponse(session)) return session;
  const rows = await sql(
    `select r.id, r.target_type, r.category, r.details, r.status, r.outcome, r.moderator_note, r.created_at,
            reporter.handle as reporter_handle,
            target.handle as target_handle,
            r.message_evidence, p.id as post_id, p.media_id, m.mime as media_mime, p.body as post_body, p.hidden as post_hidden, p.removed as post_removed, p.pii_flags
     from reports r
     join users reporter on reporter.id = r.reporter_id
     left join users target on target.id = r.target_user_id
     left join posts p on p.id = r.target_post_id
     left join media m on m.id = p.media_id
     order by case when r.status in ('open', 'reviewing') then 0 else 1 end, r.created_at desc
     limit 80`,
  );
  return json({ reports: rows });
}
