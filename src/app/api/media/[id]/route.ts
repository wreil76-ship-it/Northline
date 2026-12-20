import { getSession } from "@/lib/auth";
import { sqlOne } from "@/lib/db";
import { blockedEitherWay, canViewAuthor } from "@/lib/social";
import { readUpload } from "@/lib/uploads";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await getSession(request);
  if (!session) return new Response("Sign in required", { status: 401 });
  const { id } = await context.params;
  const media = await sqlOne<{ owner_id: string; mime: string; bytes: Buffer | Uint8Array }>(
    "select owner_id, mime, bytes from media where id = $1",
    [id],
  );
  if (!media) return new Response("Not found", { status: 404 });

  const post = await sqlOne<{
    author_id: string;
    hidden: boolean;
    removed: boolean;
    visibility: string;
    suspended: boolean;
  }>(
    `select p.author_id, p.hidden, p.removed, u.visibility, u.suspended
     from posts p join users u on u.id = p.author_id
     where p.media_id = $1
     order by p.created_at desc limit 1`,
    [id],
  );

  if (media.owner_id !== session.user.id) {
    if (!post || post.removed) return new Response("Not found", { status: 404 });
    if (post.suspended && session.user.role !== "moderator") return new Response("Not found", { status: 404 });
    if (post.hidden && session.user.role !== "moderator" && post.author_id !== session.user.id) {
      return new Response("Not found", { status: 404 });
    }
    if (await blockedEitherWay(session.user.id, post.author_id)) return new Response("Not found", { status: 404 });
    if (!(await canViewAuthor(session.user, post.author_id, post.visibility))) {
      return new Response("Not found", { status: 404 });
    }
  }

  const disk = await readUpload(id);
  const bytes = disk ?? (Buffer.isBuffer(media.bytes) ? media.bytes : Buffer.from(media.bytes));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": media.mime,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}
