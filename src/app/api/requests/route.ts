import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { json } from "@/lib/http";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const rows = await sql<{ handle: string; display_name: string; created_at: string }>(
    `select u.handle, u.display_name, f.created_at
     from follows f join users u on u.id = f.follower_id
     where f.followee_id = $1 and f.status = 'pending'
     order by f.created_at desc`,
    [session.user.id],
  );
  return json({
    requests: rows.map((r) => ({ handle: r.handle, displayName: r.display_name, createdAt: r.created_at })),
  });
}
