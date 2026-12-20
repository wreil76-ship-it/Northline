import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { cleanText } from "@/lib/text";

const CATEGORIES = new Set(["doxxing", "harassment", "threats", "impersonation", "spam"]);

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const rows = await sql(
    `select r.id, r.target_type, r.category, r.details, r.status, r.outcome, r.moderator_note, r.created_at, r.resolved_at,
            p.body as post_body, u.handle as target_handle
     from reports r
     left join posts p on p.id = r.target_post_id
     left join users u on u.id = r.target_user_id
     where r.reporter_id = $1
     order by r.created_at desc
     limit 50`,
    [session.user.id],
  );
  return json({ reports: rows });
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit(`report:${session.user.id}`, 10, 60_000)) {
    return error("Too many reports. Try again shortly.", 429);
  }
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);
  const category = typeof body.category === "string" ? body.category : "";
  if (!CATEGORIES.has(category)) return error("Choose a report category.", 400);
  const details = cleanText(body.details, 500);
  const targetType = body.targetType === "profile" ? "profile" : "post";

  if (targetType === "post") {
    const postId = typeof body.postId === "string" ? body.postId : "";
    const post = await sqlOne<{ id: string; author_id: string }>("select id, author_id from posts where id = $1", [postId]);
    if (!post) return error("Post not found.", 404);
    if (post.author_id === session.user.id) return error("You cannot report your own post.", 400);
    await sql(
      `insert into reports (reporter_id, target_type, target_post_id, target_user_id, category, details)
       values ($1, 'post', $2, $3, $4, $5)`,
      [session.user.id, post.id, post.author_id, category, details],
    );
  } else {
    const handle = cleanText(body.handle, 20).toLowerCase();
    const user = await sqlOne<{ id: string }>("select id from users where handle = $1", [handle]);
    if (!user) return error("Account not found.", 404);
    if (user.id === session.user.id) return error("You cannot report your own profile.", 400);
    await sql(
      `insert into reports (reporter_id, target_type, target_user_id, category, details)
       values ($1, 'profile', $2, $3, $4)`,
      [session.user.id, user.id, category, details],
    );
  }
  return json({ ok: true }, 201);
}
