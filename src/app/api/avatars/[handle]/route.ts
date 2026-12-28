import { isAdminUser } from "@/lib/admin";
import { getSession } from "@/lib/auth";
import { sqlOne, withTransaction } from "@/lib/db";
import { blockedEitherWay } from "@/lib/social";
import { normalizeHandle } from "@/lib/text";
import { readUpload } from "@/lib/uploads";
import { mediaHeld, type MediaReviewStatus } from "@/lib/media-review";
import { ageRestricted, publicAgeSql } from "@/lib/age-policy";

export async function GET(request: Request, context: { params: Promise<{ handle: string }> }) {
  const session = await getSession(request);
  if (!session) return new Response("Sign in required", { status: 401 });
  if (ageRestricted(session.user)) return new Response("Unavailable", { status: 403 });

  const handle = normalizeHandle((await context.params).handle);
  const user = await sqlOne<{
    id: string;
    avatar_id: string | null;
    suspended: boolean;
  }>(`select id, avatar_id, suspended from users u where handle = $1 and (${publicAgeSql("u")} or id=$2)`, [handle, session.user.id]);
  if (!user?.avatar_id) return new Response("Not found", { status: 404 });
  const avatarId=user.avatar_id;

  const admin = await isAdminUser(session.user);
  if (user.suspended && session.user.role !== "moderator" && !admin) {
    return new Response("Not found", { status: 404 });
  }
  if (user.id !== session.user.id && (await blockedEitherWay(session.user.id, user.id))) {
    return new Response("Not found", { status: 404 });
  }

  return withTransaction(async query=>{
  const [media] = await query<{ mime: string; bytes: Buffer | Uint8Array; review_status: MediaReviewStatus }>(
    "select mime, bytes, review_status from media where id=$1 and owner_id=$2 and not safety_quarantined and not podcast_audio for share",
    [avatarId,user.id],
  );
  if (!media || (user.id !== session.user.id && mediaHeld(media.review_status))) return new Response("Not found", { status: 404 });

  const disk = await readUpload(avatarId);
  const bytes = disk ?? (Buffer.isBuffer(media.bytes) ? media.bytes : Buffer.from(media.bytes));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": media.mime,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
  });
}
