import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { error, json } from "@/lib/http";

const validID = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  if (!validID(id)) return error("Post not found.", 404);
  const rows = await sql(
    `update users set pinned_post_id = $1
     where id = $2 and not suspended and exists (
       select 1 from posts where id = $1 and author_id = $2
       and not hidden and not removed and reply_to_id is null
     ) returning id`,
    [id, session.user.id],
  );
  if (!rows.length) return error("Post not found.", 404);
  return json({ ok: true });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  if (!validID(id)) return error("Post not found.", 404);
  await sql("update users set pinned_post_id = null where id = $2 and pinned_post_id = $1", [id, session.user.id]);
  return json({ ok: true });
}
