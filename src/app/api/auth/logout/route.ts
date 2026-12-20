import { getSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import { assertCsrf, clearSessionCookie, error, json } from "@/lib/http";

export async function POST(request: Request) {
  const csrfError = assertCsrf(request);
  if (csrfError) return error(csrfError, 403);
  const session = await getSession(request);
  if (session) {
    await sql("update sessions set revoked_at = now() where id = $1", [session.sessionId]);
  }
  const response = json({ ok: true });
  clearSessionCookie(response, request);
  return response;
}
