import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { normalizeHandle } from "@/lib/text";

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true, admin: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);
  const handle = normalizeHandle(body.handle);
  if (!handle) return error("Choose an account.", 400);
  if (typeof body.suspended !== "boolean") return error("Choose suspend or unsuspend.", 400);

  const target = await sqlOne<{ id: string; handle: string; suspended: boolean }>(
    "select id, handle, suspended from users where handle = $1",
    [handle],
  );
  if (!target) return error("Account not found.", 404);
  if (target.id === session.user.id && body.suspended) {
    return error("You cannot suspend your own account.", 400);
  }

  await sql("update users set suspended = $2 where id = $1", [target.id, body.suspended]);
  if (body.suspended) {
    await sql("update sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [target.id]);
  }
  return json({
    ok: true,
    handle: target.handle,
    status: body.suspended ? "suspended" : "active",
  });
}
