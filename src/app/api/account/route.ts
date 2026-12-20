import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { clearSessionCookie, error, json, readJson } from "@/lib/http";

export async function DELETE(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  if (body?.confirm !== session.user.handle) {
    return error("Type your handle to confirm deletion.", 400);
  }
  await sql("delete from users where id = $1", [session.user.id]);
  const response = json({ ok: true });
  clearSessionCookie(response, request);
  return response;
}
