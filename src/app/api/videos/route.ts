import { sql, sqlOne } from "@/lib/db";
import { mediaReviewEnabled } from "@/lib/media-review";
import { requireUser, isResponse } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { mediaStorageWouldExceed } from "@/lib/avatars";
import { hitRateLimit } from "@/lib/rate-limit";
import { encodeVideo, VideoInputError } from "@/lib/videos";

export const runtime = "nodejs";
const cache = globalThis as typeof globalThis & { giverVideoBusy?: boolean; giverListeningEncodeBusy?:boolean };

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  // The site's single VM handles only one parse/encode at a time.
  if (cache.giverVideoBusy || cache.giverListeningEncodeBusy) return error("Another clip is processing. Try again in a moment.", 503);
  cache.giverVideoBusy = true;
  try {
    if (await hitRateLimit(`video:${session.user.id}`, 10, 60 * 60 * 1000)) {
      return error("Video upload limit reached. Try again later.", 429);
    }
    // Clean up old clips that were uploaded but never published.
    await sql(`delete from media m where m.mime = 'video/mp4' and m.created_at < now() - interval '2 days'
       and not exists (select 1 from posts p where p.media_id = m.id)`);
    const processed = await encodeVideo(request);
    if (await mediaStorageWouldExceed(processed.output.length)) {
      return error("Media storage is full. Try again later.", 507);
    }
    const saved = await sqlOne<{ id: string }>(
      `insert into media (owner_id, mime, bytes, width, height, metadata_stripped, review_status)
       values ($1, 'video/mp4', $2, $3, $4, true, $5) returning id`,
      [session.user.id, processed.output, processed.width, processed.height, mediaReviewEnabled() ? "pending" : "unreviewed"],
    );
    return saved ? json({ id: saved.id, mediaKind: "video" }, 201) : error("Could not save the video.", 500);
  } catch (err) {
    if (err instanceof VideoInputError) return error(err.message, err.status);
    return error("Could not save the video. Try again shortly.", 500);
  } finally {
    cache.giverVideoBusy = false;
  }
}
