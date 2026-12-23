import { requireUser, isResponse } from "@/lib/guard";
import { json, error } from "@/lib/http";
import { sql } from "@/lib/db";
import { mediaReviewEnabled, REVIEWABLE_MEDIA } from "@/lib/media-review";

export async function GET(request: Request) {
  const session = await requireUser(request, { reportReviewer: true });
  if (isResponse(session)) return session;
  const [summary] = await sql<{ pending:string; legacy:string; photos:string; videos:string; avatars:string; oldest:string|null }>(`
    select count(*)::text as pending,
      count(*) filter (where m.review_status='unreviewed')::text as legacy,
      count(*) filter (where m.mime<>'video/mp4' and u.avatar_id is distinct from m.id)::text as photos,
      count(*) filter (where m.mime='video/mp4')::text as videos,
      count(*) filter (where u.avatar_id=m.id)::text as avatars,
      min(m.created_at) as oldest
    from media m join users u on u.id=m.owner_id
    where m.review_status in ('pending','unreviewed') and ${REVIEWABLE_MEDIA}
  `);
  const summaryView = {pending:Number(summary?.pending??0),legacy:Number(summary?.legacy??0),
    photos:Number(summary?.photos??0),videos:Number(summary?.videos??0),avatars:Number(summary?.avatars??0),oldest:summary?.oldest??null};
  if (!mediaReviewEnabled()) return json({enabled:false,items:[],hasMore:false,summary:summaryView});
  const raw = new URL(request.url).searchParams.get("page") ?? "1";
  const page = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(page) || page < 1 || page > 10000) return error("Invalid queue page.",400);
  const rows = await sql(`
    select m.id,m.mime,m.created_at as "createdAt",u.handle,
      (u.avatar_id = m.id) as avatar,
      (m.owner_id = $1) as "ownMedia"
    from media m join users u on u.id=m.owner_id
    where m.review_status in ('pending','unreviewed') and ${REVIEWABLE_MEDIA}
    order by m.created_at,m.id limit 21 offset $2
  `,[session.user.id,(page-1)*20]);
  return json({enabled:true,items:rows.slice(0,20),hasMore:rows.length>20,summary:summaryView});
}
