import { isResponse, requireUser } from "@/lib/guard";
import { parseAdminHandles } from "@/lib/admin";
import { sql, withTransaction } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { isValidHandle, normalizeHandle } from "@/lib/text";

export async function GET(request: Request) {
  const session = await requireUser(request, { admin: true });
  if (isResponse(session)) return session;
  const moderators = await sql<{ handle: string; suspended: boolean }>(
    "select handle, suspended from users where role = 'moderator' order by handle");
  return json({ moderators });
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true, admin: true });
  if (isResponse(session)) return session;
  // Role grants must never rely on the local-development admin fallback.
  const owners = parseAdminHandles();
  if (!owners.includes(session.user.handle.toLowerCase())) return error("Only a configured owner can change roles.", 403);
  const data = await readJson(request);
  const rawHandle = typeof data?.handle === "string" ? data.handle.trim().replace(/^@/, "") : "";
  const handle = normalizeHandle(rawHandle);
  if (!isValidHandle(handle) || rawHandle.length > 20) return error("Enter an exact member handle.", 400);
  if (owners.includes(handle)) return error("Owner access is managed separately.", 400);
  const role = data?.role;
  if (role !== "moderator" && role !== "user") return error("Choose grant or revoke moderator access.", 400);

  const result = await withTransaction(async (query) => {
    const [target] = await query<{ id: string; role: string; suspended: boolean }>(
      "select id, role, suspended from users where handle = $1 for update", [handle]);
    if (!target) return { status: 404, message: "Account not found." };
    if (target.suspended && role === "moderator") return { status: 409, message: "Unsuspend the account before granting moderator access." };
    if (target.role !== role) {
      await query("update users set role = $2 where id = $1", [target.id, role]);
      await query("insert into moderator_role_changes (changed_by, member_id, new_role) values ($1, $2, $3)",
        [session.user.id, target.id, role]);
    }
    return { status: 200, message: "Role updated." };
  });
  return result.status === 200 ? json({ ok: true, handle, role }) : error(result.message, result.status);
}
