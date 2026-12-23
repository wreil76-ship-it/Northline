import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { error, json } from "@/lib/http";
import { getThread } from "@/lib/social";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const thread = await getThread(session.user, id);
  if (!thread) return error("Post not found.", 404);
  return json(thread);
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const result = await sql(
    `with removed_post as (update posts set removed = true, giphy_id = null where id = $1 and author_id = $2 and removed = false returning id),
     cleared as (update users set pinned_post_id = null where id = $2 and pinned_post_id in (select id from removed_post))
     select id from removed_post`,
    [id, session.user.id],
  );
  if (result.length === 0) return error("Post not found.", 404);
  return json({ ok: true });
}
