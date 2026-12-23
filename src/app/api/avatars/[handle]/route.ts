import { isAdminUser } from "@/lib/admin";
import { getSession } from "@/lib/auth";
import { sqlOne } from "@/lib/db";
import { blockedEitherWay } from "@/lib/social";
import { normalizeHandle } from "@/lib/text";
import { readUpload } from "@/lib/uploads";
import { mediaHeld, type MediaReviewStatus } from "@/lib/media-review";

export async function GET(request: Request, context: { params: Promise<{ handle: string }> }) {
  const session = await getSession(request);
  if (!session) return new Response("Sign in required", { status: 401 });

  const handle = normalizeHandle((await context.params).handle);
  const user = await sqlOne<{
    id: string;
    avatar_id: string | null;
    suspended: boolean;
  }>("select id, avatar_id, suspended from users where handle = $1", [handle]);
  if (!user?.avatar_id) return new Response("Not found", { status: 404 });

  const admin = await isAdminUser(session.user);
  if (user.suspended && session.user.role !== "moderator" && !admin) {
    return new Response("Not found", { status: 404 });
  }
  if (user.id !== session.user.id && (await blockedEitherWay(session.user.id, user.id))) {
    return new Response("Not found", { status: 404 });
  }

  const media = await sqlOne<{ mime: string; bytes: Buffer | Uint8Array; review_status: MediaReviewStatus }>(
    "select mime, bytes, review_status from media where id = $1",
    [user.avatar_id],
  );
  if (!media || (user.id !== session.user.id && mediaHeld(media.review_status))) return new Response("Not found", { status: 404 });

  const disk = await readUpload(user.avatar_id);
  const bytes = disk ?? (Buffer.isBuffer(media.bytes) ? media.bytes : Buffer.from(media.bytes));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": media.mime,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
