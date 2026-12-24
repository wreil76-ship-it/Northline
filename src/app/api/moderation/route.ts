import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { error, json } from "@/lib/http";
import { REPORT_CATEGORY_VALUES, PRIORITY_REPORT_CATEGORIES } from "@/lib/report-categories";

const STATUSES = new Set(["all", "active", "open", "reviewing", "closed"]);
const CATEGORIES = new Set(["all", ...REPORT_CATEGORY_VALUES]);

export async function GET(request: Request) {
  const session = await requireUser(request, { reportReviewer: true });
  if (isResponse(session)) return session;
  const params = new URL(request.url).searchParams;
  const status = params.get("status") ?? "all";
  const category = params.get("category") ?? "all";
  const rawPage = params.get("page") ?? "1";
  const page = Number(rawPage);
  if (!STATUSES.has(status) || !CATEGORIES.has(category) || !/^\d+$/.test(rawPage) || !Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return error("Invalid moderation queue filters.", 400);
  }

  // Preserve the legacy API's page length for older installed clients.
  const pageSize = params.has("page") ? 40 : 80;
  const rows = await sql(
    `select r.id, r.target_type, r.category, r.details, r.status, r.outcome, r.moderator_note, r.created_at, r.resolved_at,
            reporter.handle as reporter_handle,
            target.handle as target_handle,
            r.message_evidence, p.id as post_id, p.media_id, (select coalesce(jsonb_agg(pp.media_id order by pp.position), '[]'::jsonb) from post_photos pp where pp.post_id=p.id) as extra_photo_ids, m.mime as media_mime, p.body as post_body, p.edited_at, (select coalesce(jsonb_agg(jsonb_build_object('body', e.body, 'replaced_at',e.replaced_at) order by e.replaced_at, e.id), '[]'::jsonb) from post_edit_history e where e.post_id=p.id) as post_edits, p.hidden as post_hidden, p.removed as post_removed, p.pii_flags
     from reports r
     join users reporter on reporter.id = r.reporter_id
     left join users target on target.id = r.target_user_id
     left join posts p on p.id = r.target_post_id
     left join media m on m.id = p.media_id
     where ($1 = 'all'
          or ($1 = 'active' and r.status in ('open', 'reviewing'))
          or ($1 = 'closed' and r.status not in ('open', 'reviewing'))
          or ($1 in ('open', 'reviewing') and r.status = $1))
       and ($2 = 'all' or r.category = $2)
     order by
       case when r.status in ('open', 'reviewing') then 0 else 1 end,
       case when r.status in ('open', 'reviewing') and r.category = any($5::text[]) then 0 else 1 end,
       case when r.status in ('open', 'reviewing') then r.created_at end asc,
       case when r.status not in ('open', 'reviewing') then coalesce(r.resolved_at, r.created_at) end desc,
       r.id asc
     limit $3 offset $4`,
    [status, category, pageSize + 1, (page - 1) * pageSize, [...PRIORITY_REPORT_CATEGORIES]],
  );
  const [counts] = await sql<{ open: number; reviewing: number; closed: number; urgent: number }>(
    `select
       count(*) filter (where status = 'open')::int as open,
       count(*) filter (where status = 'reviewing')::int as reviewing,
       count(*) filter (where status not in ('open', 'reviewing'))::int as closed,
       count(*) filter (where status in ('open', 'reviewing') and category = any($1::text[]))::int as urgent
     from reports`,
    [[...PRIORITY_REPORT_CATEGORIES]],
  );
  return json({ reports: rows.slice(0, pageSize), counts, hasMore: rows.length > pageSize, page });
}
