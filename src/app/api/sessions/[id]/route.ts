import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { clearSessionCookie, error, json } from "@/lib/http";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const updated = await sql(
    "update sessions set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null returning id",
    [id, session.user.id],
  );
  if (updated.length === 0) return error("Session not found.", 404);
  const response = json({ ok: true, current: id === session.sessionId });
  if (id === session.sessionId) clearSessionCookie(response, request);
  return response;
}
