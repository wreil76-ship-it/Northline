import { createHash } from "node:crypto";
import { parseAdminHandles } from "./admin";
import { detectPii } from "./pii";
import { publicationSafetyProblem } from "./publication-safety";
import { sql, withTransaction } from "./db";

export const youthDigest = (body: string) => createHash("sha256").update(body).digest("hex");
// Never auto-approve. This is a conservative precondition for human review,
// not an assessment that the post is appropriate. Do not allow links, account
// mentions, attachments, sensitive identifiers or embedded markup in this feed.
export function youthReviewableBody(body: string): boolean {
  const normalized = body.normalize("NFKC");
  return Boolean(normalized.trim()) && normalized.length <= 1400 &&
    !/[<>@]|(?:https?:|www\.|\b[a-z0-9.-]+\.[a-z]{2,}\b)/i.test(normalized) &&
    !/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(normalized) &&
    detectPii(normalized).length === 0 && !publicationSafetyProblem(normalized);
}
type Candidate = { id: string; body: string; created_at: string; author_handle: string; approved_hash: string | null };
const eligible = `
  not p.hidden and not p.removed and not u.suspended
  and u.age_band = 'adult' and u.visibility = 'public'
  and p.reply_to_id is null and p.quote_of_id is null and p.media_id is null and p.giphy_id is null
  and coalesce(cardinality(p.pii_flags),0) = 0
  and p.created_at > now() - interval '30 days'
  and not exists (select 1 from reports r where r.target_post_id=p.id and r.status in ('open','reviewing'))
`;

export async function youthFeed(viewerId: string) {
  const rows = await sql<{ id: string; body: string; body_hash: string; approved_at: string }>(
    `select p.id, p.body, y.body_hash, y.approved_at from youth_safe_posts y
      join posts p on p.id = y.post_id join users u on u.id = p.author_id
      join users reviewer on reviewer.id = y.approved_by
      where ${eligible} and y.approved_at > now() - interval '7 days' and not reviewer.suspended and reviewer.age_band = 'adult' and reviewer.id <> p.author_id
      and (reviewer.role = 'moderator' or reviewer.handle = any($2::text[]))
      and not exists (select 1 from blocks b where (b.blocker_id=$1 and b.blocked_id=u.id) or (b.blocker_id=u.id and b.blocked_id=$1))
      and not exists (select 1 from mutes m where m.muter_id=$1 and m.muted_id=u.id)
      and not exists (select 1 from muted_keywords k where k.user_id=$1 and position(lower(k.phrase) in lower(p.body))>0)
      order by y.approved_at desc limit 100`, [viewerId, parseAdminHandles()]);
  // Deliberately omit author profile fields, identifiers, comments, URLs,
  // attachments, likes, boost counts, and all interactive link targets.
  return rows.filter(row => youthReviewableBody(row.body) && youthDigest(row.body) === row.body_hash)
    .slice(0, 40).map(row => ({ id: row.id, body: row.body, approvedAt: row.approved_at }));
}

export async function youthReviewQueue(reviewerId: string) {
  const rows = await sql<Candidate>(
    `select p.id, p.body, p.created_at, u.handle as author_handle,
      case when y.approved_at > now() - interval '7 days' and not reviewer.suspended and reviewer.age_band='adult'
        and reviewer.id <> p.author_id and (reviewer.role='moderator' or reviewer.handle=any($2::text[])) then y.body_hash else null end as approved_hash
      from posts p join users u on u.id=p.author_id left join youth_safe_posts y on y.post_id=p.id left join users reviewer on reviewer.id=y.approved_by
      where ${eligible} and p.author_id <> $1 and p.created_at > now() - interval '30 days'
      order by case when y.post_id is null then 0 else 1 end, p.created_at desc limit 200`, [reviewerId, parseAdminHandles()]);
  return rows.filter(row => youthReviewableBody(row.body)).slice(0, 60).map(row => {
    const digest = youthDigest(row.body);
    return { id: row.id, body: row.body, digest, author: row.author_handle,
      approved: row.approved_hash === digest, createdAt: row.created_at };
  });
}
export async function youthReviewChange(reviewerId: string, id: string, action: "approve" | "revoke", digest: string) {
  if (action === "revoke") {
    await sql("delete from youth_safe_posts where post_id=$1", [id]);
    return true;
  }
  return withTransaction(async q => {
    const [post] = await q<{ body: string }>(`select p.body from posts p join users u on u.id=p.author_id where p.id=$1 and ${eligible} and p.author_id<>$2 and exists (
      select 1 from users reviewer where reviewer.id=$2 and not reviewer.suspended and reviewer.age_band='adult'
      and (reviewer.role='moderator' or reviewer.handle=any($3::text[]))) for update of p,u`, [id, reviewerId, parseAdminHandles()]);
    if (!post || !youthReviewableBody(post.body) || youthDigest(post.body) !== digest) return false;
    await q(`insert into youth_safe_posts (post_id, body_hash, approved_by)
      values ($1,$2,$3) on conflict (post_id) do update set body_hash=excluded.body_hash,
      approved_by=excluded.approved_by, approved_at=now()`, [id,digest,reviewerId]);
    return true;
  });
}
