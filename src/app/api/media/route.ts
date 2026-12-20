import sharp from "sharp";
import { isResponse, requireUser } from "@/lib/guard";
import { sqlOne } from "@/lib/db";
import { error, json } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";

const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit(`media:${session.user.id}`, 10, 60_000)) {
    return error("Too many uploads. Try again shortly.", 429);
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return error("Choose an image to upload.", 400);
  if (file.size > MAX_BYTES) return error("Images must be 4 MB or smaller.", 400);
  const input = Buffer.from(await file.arrayBuffer());
  let output: Buffer;
  let width = 0;
  let height = 0;
  try {
    const image = sharp(input, { failOn: "truncated", animated: false }).rotate();
    const meta = await image.metadata();
    if (!meta.format || !["jpeg", "png", "webp", "gif"].includes(meta.format)) {
      return error("Use a JPEG, PNG, WebP, or GIF image.", 400);
    }
    const processed = await image
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    output = processed.data;
    width = processed.info.width;
    height = processed.info.height;
  } catch {
    return error("That file could not be read as an image.", 400);
  }

  const saved = await sqlOne<{ id: string }>(
    `insert into media (owner_id, mime, bytes, width, height, metadata_stripped)
     values ($1, 'image/webp', $2, $3, $4, true)
     returning id`,
    [session.user.id, output, width, height],
  );
  return json({ id: saved?.id, metadataStripped: true, width, height }, 201);
}
