import { requireUser, isResponse } from "@/lib/guard";
import { json, error } from "@/lib/http";
import { sql } from "@/lib/db";
import { mediaReviewEnabled, REVIEWABLE_MEDIA } from "@/lib/media-review";

export async function GET(request: Request) {
  const session = await requireUser(request, { reportReviewer: true });
  if (isResponse(session)) return session;
  if (!mediaReviewEnabled()) return json({enabled:false,items:[],hasMore:false});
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
  return json({enabled:true,items:rows.slice(0,20),hasMore:rows.length>20});
}
