import sharp from "sharp";
import { isResponse } from "@/lib/guard";
import { sqlOne } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { requireGiphyUser } from "@/lib/giphy-guard";
import { fetchGifDownload, giphyConfigured, sanitizeGifId } from "@/lib/giphy";
import { MAX_MEDIA_BYTES, MAX_MEDIA_COUNT } from "@/lib/limits";
import { saveUpload } from "@/lib/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await requireGiphyUser(request, { mutate: true, bucket: "attach", userLimit: 10, ipLimit: 20 });
  if (isResponse(session)) return session;
  if (!giphyConfigured()) {
    return error("GIF search will turn on once GIPHY_API_KEY is set on the server.", 503);
  }
  const body = await readJson(request);
  const id = sanitizeGifId(body?.id);
  if (!id) return error("Choose a GIF to attach.", 400);

  let downloaded: { bytes: Buffer; mime: string; title: string } | null;
  try {
    downloaded = await fetchGifDownload(id);
  } catch {
    return error("That GIF could not be downloaded.", 502);
  }
  if (!downloaded) return error("That GIF is not available.", 404);

  let output: Buffer;
  let width = 0;
  let height = 0;
  try {
    const image = sharp(downloaded.bytes, {
      failOn: "truncated",
      animated: true,
      limitInputPixels: 268_402_689,
    });
    const meta = await image.metadata();
    if (!meta.format || !["gif", "webp", "png", "jpeg"].includes(meta.format)) {
      return error("That GIF could not be read.", 400);
    }
    const processed = await image
      .resize({ width: 800, height: 800, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 78, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    output = processed.data;
    width = processed.info.width;
    height = processed.info.height;
  } catch {
    return error("That GIF could not be processed.", 400);
  }

  const usage = await sqlOne<{ n: string; bytes: string }>(
    "select count(*)::text as n, coalesce(sum(octet_length(bytes)), 0)::text as bytes from media",
  );
  if (Number(usage?.n ?? 0) >= MAX_MEDIA_COUNT || Number(usage?.bytes ?? 0) + output.length > MAX_MEDIA_BYTES) {
    return error("Image storage is full. Try again later.", 507);
  }

  const saved = await sqlOne<{ id: string }>(
    `insert into media (owner_id, mime, bytes, width, height, metadata_stripped)
     values ($1, 'image/webp', $2, $3, $4, true)
     returning id`,
    [session.user.id, output, width, height],
  );
  if (saved?.id) await saveUpload(saved.id, output);
  return json({ id: saved?.id, metadataStripped: true, width, height, title: downloaded.title }, 201);
}
