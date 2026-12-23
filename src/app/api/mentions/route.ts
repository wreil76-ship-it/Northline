import { publicAgeSql } from "@/lib/age-policy";
import { sql } from "@/lib/db";
import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";
import { MENTION_QUERY } from "@/lib/mention-text";
import { rateLimitRetryAfter } from "@/lib/rate-limit";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const q = new URL(request.url).searchParams.get("q") ?? "";
  if (!MENTION_QUERY.test(q)) return json({ people: [] });
  const viewer = session.user.id;
  // Suggestions are narrower than generic search; do not disclose private
  // details or recommend tags that violate the member's current preferences.
  const retryAfter = await rateLimitRetryAfter([
    { bucket: "mention-search:" + viewer, limit: 60, windowMs: 60_000 },
    { bucket: "mention-search-hour:" + viewer, limit: 300, windowMs: 3_600_000 },
  ]);
  if (retryAfter !== null) return json({ error: "Too many account searches.", retryAfter }, 429, { "Retry-After": String(retryAfter) });
  const rows = await sql<{ handle: string; display_name: string }>(
    `select u.handle, u.display_name from users u
      where u.id <> $1 and not u.suspended and ${publicAgeSql("u")} and u.search_indexable
        and (left(u.handle, length($2)) = $2 or left(lower(u.display_name), length($2)) = $2)
        and (u.visibility = 'public' or exists (
          select 1 from follows f where f.follower_id = $1 and f.followee_id = u.id and f.status = 'accepted'))
        and (u.mention_policy = 'everyone' or (u.mention_policy = 'following' and exists (
          select 1 from follows f where f.follower_id = u.id and f.followee_id = $1 and f.status = 'accepted')))
        and not exists (select 1 from blocks b where (b.blocker_id = $1 and b.blocked_id = u.id)
          or (b.blocker_id = u.id and b.blocked_id = $1))
        and not exists (select 1 from mutes m where (m.muter_id = $1 and m.muted_id = u.id)
          or (m.muter_id = u.id and m.muted_id = $1))
        and not exists (select 1 from muted_keywords k where k.user_id = $1
          and (position(lower(k.phrase) in lower(u.display_name)) > 0 or position(lower(k.phrase) in u.handle) > 0))
      order by (u.handle = $2) desc, (left(u.handle,length($2)) = $2) desc,
         exists (select 1 from follows f where f.follower_id = $1 and f.followee_id = u.id and f.status = 'accepted') desc,
         u.handle limit 8`,
    [viewer, q.toLowerCase()],
  );
  return json({ people: rows.map(row => ({ handle: row.handle, displayName: row.display_name })) });
}
