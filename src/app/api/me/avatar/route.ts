import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne } from "@/lib/db";
import { error, json } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { processImage, readUploadedImage } from "@/lib/images";
import { mediaStorageWouldExceed, removeStoredMedia, saveProcessedMedia } from "@/lib/avatars";
import { avatarUrl } from "@/lib/avatar-url";
import { mediaReviewEnabled } from "@/lib/media-review";

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit(`avatar:${session.user.id}`, 10, 60_000)) {
    return error("Too many uploads. Try again shortly.", 429);
  }

  const uploaded = await readUploadedImage(request);
  if (!uploaded.ok) return error(uploaded.error, uploaded.status);

  const processed = await processImage(uploaded.input, { width: 512, height: 512, fit: "cover" });
  if ("error" in processed) return error(processed.error, 400);

  const current = await sqlOne<{ avatar_id: string | null }>("select avatar_id from users where id = $1", [
    session.user.id,
  ]);
  if (await mediaStorageWouldExceed(processed.output.length, current?.avatar_id)) {
    return error("Image storage is full. Try again later.", 507);
  }

  const avatarId = await saveProcessedMedia({
    ownerId: session.user.id,
    bytes: processed.output,
    width: processed.width,
    height: processed.height,
  });
  if (!avatarId) return error("Could not save the profile picture.", 500);

  try {
    await sql("update users set avatar_id = $2 where id = $1", [session.user.id, avatarId]);
  } catch {
    await removeStoredMedia(avatarId);
    return error("Could not save the profile picture.", 500);
  }

  if (current?.avatar_id && current.avatar_id !== avatarId) {
    await removeStoredMedia(current.avatar_id);
  }

  return json(
    {
      avatarId,
      avatarUrl: avatarUrl(session.user.handle, avatarId),
      metadataStripped: true,
      ...(mediaReviewEnabled() ? { reviewStatus: "pending" } : {}),
      width: processed.width,
      height: processed.height,
    },
    201,
  );
}

export async function DELETE(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;

  const current = await sqlOne<{ avatar_id: string | null }>("select avatar_id from users where id = $1", [
    session.user.id,
  ]);
  await sql("update users set avatar_id = null where id = $1", [session.user.id]);
  await removeStoredMedia(current?.avatar_id);
  return json({ ok: true, avatarId: null, avatarUrl: null });
}
