import { podcastsEnabled,podcastVisible } from "@/lib/podcasts";
import { communityGifsEnabled,libraryVisible } from "@/lib/community-gifs";
import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { error, json } from "@/lib/http";
import { parseAdminHandles } from "@/lib/admin";
import { CHILD_SAFETY_REPORT_CATEGORY, REPORT_CATEGORY_VALUES, PRIORITY_REPORT_CATEGORIES } from "@/lib/report-categories";

const STATUSES = new Set(["all", "active", "open", "reviewing", "closed"]);
const CATEGORIES = new Set(["all", ...REPORT_CATEGORY_VALUES]);

export async function GET(request: Request) {
  const session = await requireUser(request, { reportReviewer: true });
  if (isResponse(session)) return session;
  // No development fallback or ordinary moderator role grants access to child cases.
  const childCaseOwner = parseAdminHandles().includes(session.user.handle.toLowerCase());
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
    `select r.id, r.target_type, r.category, r.status, r.created_at, r.resolved_at,
            case when r.category=$6 then '' else r.details end as details,
            case when r.category=$6 then null else r.outcome end as outcome,
            case when r.category=$6 then null else r.moderator_note end as moderator_note,
            case when r.category=$6 then '' else reporter.handle end as reporter_handle,
            case when r.category=$6 then null else target.handle end as target_handle,
            case when r.category=$6 then null else r.message_evidence end as message_evidence,
            case when r.category=$6 then null else p.id end as post_id,
            case when r.category=$6 then null else m.id end as media_id,
            case when not $9::boolean or r.category=$6 or r.status not in ('open','reviewing') then null else (select g.media_id from community_gifs g join media m on m.id=g.media_id join users u on u.id=m.owner_id where g.media_id=r.community_gif_media_id and m.owner_id<>$8 and ${libraryVisible("$8")}) end as community_gif_id,
            (r.category<>$6 and r.community_gif_media_id is not null) as community_gif_actionable,
            case when not $10::boolean or r.category=$6 or r.status not in ('open','reviewing') then null else (select e.id from podcast_episodes e join podcast_shows s on s.id=e.show_id join users u on u.id=s.owner_id join media m on m.id=e.media_id where m.id=r.podcast_media_id and m.owner_id<>$8 and ${podcastVisible("$8")}) end as podcast_episode_id,
            (r.category<>$6 and r.podcast_media_id is not null) as podcast_actionable,
            exists(select 1 from go_live_report_links live where live.report_id=r.id) as live_report,
            case when r.category=$6 then '[]'::jsonb else (select coalesce(jsonb_agg(pp.media_id order by pp.position), '[]'::jsonb) from post_photos pp join media pm on pm.id=pp.media_id where pp.post_id=p.id and not pm.safety_quarantined) end as extra_photo_ids,
            case when r.category=$6 then null else m.mime end as media_mime,
            case when r.category=$6 then null else p.body end as post_body,
            case when r.category=$6 then null else p.edited_at end as edited_at,
            case when r.category=$6 then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('body', e.body, 'replaced_at',e.replaced_at) order by e.replaced_at, e.id), '[]'::jsonb) from post_edit_history e where e.post_id=p.id) end as post_edits,
            case when r.category=$6 then null else p.hidden end as post_hidden,
            case when r.category=$6 then null else p.removed end as post_removed,
            case when r.category=$6 then null else p.pii_flags end as pii_flags,
            case when r.category=$6 then jsonb_build_object('targetType',r.target_type) else null end as child_safety_case
     from reports r
     left join users reporter on reporter.id = r.reporter_id
     left join users target on target.id = r.target_user_id
     left join posts p on p.id = r.target_post_id
     left join media m on m.id = p.media_id and not m.safety_quarantined
     where ($1 = 'all'
          or ($1 = 'active' and r.status in ('open', 'reviewing'))
          or ($1 = 'closed' and r.status not in ('open', 'reviewing'))
          or ($1 in ('open', 'reviewing') and r.status = $1))
       and ($2 = 'all' or r.category = $2)
       and ($7::boolean or r.category <> $6)
       and (r.category=$6 or (not exists(select 1 from posts held where held.id=r.target_post_id and held.safety_quarantined)
           and not exists(select 1 from direct_messages held where held.id=r.message_id and held.safety_quarantined) and not exists(select 1 from media held where held.id=r.community_gif_media_id and held.safety_quarantined) and not exists(select 1 from community_gifs cg where cg.media_id=r.community_gif_media_id and cg.safety_reported) and not exists(select 1 from media pm where pm.id=r.podcast_media_id and pm.safety_quarantined) and not exists(select 1 from podcast_episodes pe where pe.media_id=r.podcast_media_id and pe.safety_reported) and not exists(select 1 from go_live_report_links l join go_live_chat_messages lm on lm.id=l.message_id where l.report_id=r.id and lm.safety_quarantined)))
     order by
       case when r.status in ('open', 'reviewing') then 0 else 1 end,
       case when r.status in ('open', 'reviewing') and r.category = $6 then 0 else 1 end,
       case when r.status in ('open', 'reviewing') and r.category = any($5::text[]) then 0 else 1 end,
       case when r.status in ('open', 'reviewing') then r.created_at end asc,
       case when r.status not in ('open', 'reviewing') then coalesce(r.resolved_at, r.created_at) end desc,
       r.id asc
     limit $3 offset $4`,
    [status, category, pageSize + 1, (page - 1) * pageSize, [...PRIORITY_REPORT_CATEGORIES], CHILD_SAFETY_REPORT_CATEGORY, childCaseOwner,session.user.id,communityGifsEnabled(),podcastsEnabled()],
  );
  const [counts] = await sql<{ open: number; reviewing: number; closed: number; urgent: number }>(
    `select
       count(*) filter (where status = 'open')::int as open,
       count(*) filter (where status = 'reviewing')::int as reviewing,
       count(*) filter (where status not in ('open', 'reviewing'))::int as closed,
       count(*) filter (where status in ('open', 'reviewing') and category = any($1::text[]))::int as urgent
     from reports r where ($2::boolean or category <> $3)
       and (category=$3 or (not exists(select 1 from posts held where held.id=r.target_post_id and held.safety_quarantined)
         and not exists(select 1 from direct_messages held where held.id=r.message_id and held.safety_quarantined) and not exists(select 1 from media held where held.id=r.community_gif_media_id and held.safety_quarantined) and not exists(select 1 from community_gifs cg where cg.media_id=r.community_gif_media_id and cg.safety_reported) and not exists(select 1 from media pm where pm.id=r.podcast_media_id and pm.safety_quarantined) and not exists(select 1 from podcast_episodes pe where pe.media_id=r.podcast_media_id and pe.safety_reported) and not exists(select 1 from go_live_report_links l join go_live_chat_messages lm on lm.id=l.message_id where l.report_id=r.id and lm.safety_quarantined)))`,
    [[...PRIORITY_REPORT_CATEGORIES], childCaseOwner, CHILD_SAFETY_REPORT_CATEGORY],
  );
  return json({ reports: rows.slice(0, pageSize), counts, hasMore: rows.length > pageSize, page });
}
