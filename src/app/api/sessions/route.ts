import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { json } from "@/lib/http";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const rows = await sql<{ id: string; user_agent: string; created_at: string; last_seen_at: string }>(
    `select id, user_agent, created_at, last_seen_at
     from sessions
     where user_id = $1 and revoked_at is null
     order by last_seen_at desc`,
    [session.user.id],
  );
  return json({
    sessions: rows.map((row) => ({
      id: row.id,
      userAgent: row.user_agent || "Unknown browser",
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      current: row.id === session.sessionId,
    })),
  });
}
