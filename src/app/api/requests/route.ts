import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { json } from "@/lib/http";
import { avatarUrl } from "@/lib/avatar-url";
import { publicAgeSql } from "@/lib/age-policy";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const rows = await sql<{
    handle: string;
    display_name: string;
    avatar_color: string;
    avatar_id: string | null;
    created_at: string;
  }>(
    `select u.handle, u.display_name, u.avatar_color, u.avatar_id, f.created_at
     from follows f join users u on u.id = f.follower_id
     where f.followee_id = $1 and f.status = 'pending' and not u.suspended and ${publicAgeSql("u")}
     order by f.created_at desc`,
    [session.user.id],
  );
  return json({
    requests: rows.map((r) => ({
      handle: r.handle,
      displayName: r.display_name,
      avatarColor: r.avatar_color,
      avatarId: r.avatar_id,
      avatarUrl: avatarUrl(r.handle, r.avatar_id),
      createdAt: r.created_at,
    })),
  });
}
