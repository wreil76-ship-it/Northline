import sharp from "sharp";

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_IMAGE_BODY_BYTES = MAX_IMAGE_BYTES + 64 * 1024;
export const ALLOWED_IMAGE_FORMATS = ["jpeg", "png", "webp", "gif"] as const;
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"] as const;

export async function readBodyLimited(request: Request, maxBytes: number, timeoutMs?: number): Promise<Buffer | null> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return Buffer.alloc(0);

  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  let expired = false;
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
    expired = true;
    void reader.cancel().catch(() => undefined);
  }, timeoutMs);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (expired) return null;
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    reader.releaseLock();
  }
}

export async function readUploadedImage(request: Request): Promise<
  | { ok: true; file: File; input: Buffer }
  | { ok: false; status: number; error: string }
> {
  const raw = await readBodyLimited(request, MAX_IMAGE_BODY_BYTES);
  if (!raw) return { ok: false, status: 413, error: "Images must be 4 MB or smaller." };

  const contentType = request.headers.get("content-type") ?? "";
  const form = await new Request(request.url, {
    method: "POST",
    headers: { "content-type": contentType },
    body: new Uint8Array(raw),
  })
    .formData()
    .catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return { ok: false, status: 400, error: "Choose an image to upload." };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, status: 413, error: "Images must be 4 MB or smaller." };
  if (file.type && !ALLOWED_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_TYPES)[number])) {
    return { ok: false, status: 400, error: "Use a JPEG, PNG, WebP, or GIF image." };
  }
  return { ok: true, file, input: Buffer.from(await file.arrayBuffer()) };
}

export async function processImage(
  input: Buffer,
  opts: { width: number; height: number; fit: "inside" | "cover" },
): Promise<{ output: Buffer; width: number; height: number } | { error: string }> {
  try {
    const image = sharp(input, { failOn: "truncated", animated: false }).rotate();
    const meta = await image.metadata();
    if (!meta.format || !ALLOWED_IMAGE_FORMATS.includes(meta.format as (typeof ALLOWED_IMAGE_FORMATS)[number])) {
      return { error: "Use a JPEG, PNG, WebP, or GIF image." };
    }
    const processed = await image
      .resize({
        width: opts.width,
        height: opts.height,
        fit: opts.fit,
        withoutEnlargement: opts.fit === "inside",
      })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return {
      output: processed.data,
      width: processed.info.width,
      height: processed.info.height,
    };
  } catch {
    return { error: "That file could not be read as an image." };
  }
}
