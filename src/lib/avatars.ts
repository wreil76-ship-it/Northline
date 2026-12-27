import { sqlOne, withTransaction } from "./db";
import { lockChildSafetyHoldGate } from "./child-safety-holds";
import { mediaReviewEnabled } from "./media-review";
import { MAX_MEDIA_BYTES, MAX_MEDIA_COUNT } from "./limits";
import { deleteUpload, saveUpload } from "./uploads";

export async function mediaStorageWouldExceed(extraBytes: number, replacingId?: string | null): Promise<boolean> {
  const usage = await sqlOne<{ n: string; bytes: string }>(
    "select count(*)::text as n, coalesce(sum(octet_length(bytes)), 0)::text as bytes from media",
  );
  let count = Number(usage?.n ?? 0);
  let bytes = Number(usage?.bytes ?? 0);
  if (replacingId) {
    const previous = await sqlOne<{ bytes: string }>(
      "select octet_length(bytes)::text as bytes from media where id = $1 and not safety_quarantined",
      [replacingId],
    );
    if (previous) {
      count = Math.max(0, count - 1);
      bytes = Math.max(0, bytes - Number(previous.bytes ?? 0));
    }
  }
  return count >= MAX_MEDIA_COUNT || bytes + extraBytes > MAX_MEDIA_BYTES;
}

export async function removeStoredMedia(id: string | null | undefined): Promise<void> {
  if (!id) return;
  const removed = await withTransaction(async query => {
    await lockChildSafetyHoldGate(query);
    const [row] = await query("select id from media where id=$1 and not safety_quarantined for update",[id]);
    if (!row) return false;
    const [attached] = await query("select 1 from posts where media_id = $1 union all select 1 from post_photos where media_id = $1 limit 1",[id]);
    if(attached)return false;
    const rows=await query("delete from media where id=$1 and not safety_quarantined returning id",[id]);
    return rows.length===1;
  });
  if(removed)await deleteUpload(id);
}

export async function saveProcessedMedia(opts: {
  ownerId: string;
  bytes: Buffer;
  width: number;
  height: number;
}): Promise<string | null> {
  const saved = await sqlOne<{ id: string }>(
    `insert into media (owner_id, mime, bytes, width, height, metadata_stripped, review_status)
     values ($1, 'image/webp', $2, $3, $4, true, $5)
     returning id`,
    [opts.ownerId, opts.bytes, opts.width, opts.height, mediaReviewEnabled() ? "pending" : "unreviewed"],
  );
  if (!saved?.id) return null;
  await saveUpload(saved.id, opts.bytes);
  return saved.id;
}
