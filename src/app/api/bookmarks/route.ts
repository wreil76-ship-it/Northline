import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { json } from "@/lib/http";
import { getPost } from "@/lib/social";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const rows = await sql<{ post_id: string }>(
    "select post_id from bookmarks where user_id = $1 order by created_at desc limit 50",
    [session.user.id],
  );
  const posts = [];
  for (const row of rows) {
    const post = await getPost(session.user, row.post_id);
    if (post && !post.removed) posts.push(post);
  }
  return json({ posts });
}
