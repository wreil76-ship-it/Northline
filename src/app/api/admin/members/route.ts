import { assertPublicAdminPayload, loadAdminMembers, parseMemberQuery } from "@/lib/admin-data";
import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";

export async function GET(request: Request) {
  const session = await requireUser(request, { admin: true });
  if (isResponse(session)) return session;
  const payload = await loadAdminMembers(parseMemberQuery(new URL(request.url)), session.user.id);
  assertPublicAdminPayload(payload);
  return json(payload);
}
