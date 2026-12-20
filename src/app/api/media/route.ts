import sharp from "sharp";
import { isResponse, requireUser } from "@/lib/guard";
import { sqlOne } from "@/lib/db";
import { error, json } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { MAX_MEDIA_BYTES, MAX_MEDIA_COUNT } from "@/lib/limits";
import { saveUpload } from "@/lib/uploads";

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_BODY_BYTES = MAX_BYTES + 64 * 1024;

async function readBodyLimited(request: Request, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return Buffer.alloc(0);

  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit(`media:${session.user.id}`, 10, 60_000)) {
    return error("Too many uploads. Try again shortly.", 429);
  }

  const raw = await readBodyLimited(request, MAX_BODY_BYTES);
  if (!raw) return error("Images must be 4 MB or smaller.", 413);

  const contentType = request.headers.get("content-type") ?? "";
  const form = await new Request(request.url, {
    method: "POST",
    headers: { "content-type": contentType },
    body: new Uint8Array(raw),
  })
    .formData()
    .catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return error("Choose an image to upload.", 400);
  if (file.size > MAX_BYTES) return error("Images must be 4 MB or smaller.", 413);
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
  return json({ id: saved?.id, metadataStripped: true, width, height }, 201);
}
