import { isResponse, requireUser } from "@/lib/guard";
import { sql, withTransaction } from "@/lib/db";
import { lockFounderState } from "@/lib/founder-badges";
import { forgetEngagement } from "@/lib/engagement";
import { clearSessionCookie, error, json, readJson } from "@/lib/http";
import { deleteUpload } from "@/lib/uploads";

export async function DELETE(request: Request) {
  const session = await requireUser(request, { mutate: true, accountOnly: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  if (body?.confirm !== session.user.handle) {
    return error("Type your handle to confirm deletion.", 400);
  }
  const owned = await sql<{ id: string }>("select id from media where owner_id = $1", [session.user.id]);
  await withTransaction(async (query) => {
    await lockFounderState(query);
    await query("select id from users where id=$1 for update",[session.user.id]);
    await forgetEngagement(query,session.user.id);
    await query("delete from users where id = $1", [session.user.id]);
  });
  for (const row of owned) await deleteUpload(row.id);
  const response = json({ ok: true });
  clearSessionCookie(response, request);
  return response;
}
