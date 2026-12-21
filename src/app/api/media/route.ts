import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { processImage, readUploadedImage } from "@/lib/images";
import { mediaStorageWouldExceed, saveProcessedMedia } from "@/lib/avatars";

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit(`media:${session.user.id}`, 10, 60_000)) {
    return error("Too many uploads. Try again shortly.", 429);
  }

  const uploaded = await readUploadedImage(request);
  if (!uploaded.ok) return error(uploaded.error, uploaded.status);

  const processed = await processImage(uploaded.input, { width: 1600, height: 1600, fit: "inside" });
  if ("error" in processed) return error(processed.error, 400);

  if (await mediaStorageWouldExceed(processed.output.length)) {
    return error("Image storage is full. Try again later.", 507);
  }

  const savedId = await saveProcessedMedia({
    ownerId: session.user.id,
    bytes: processed.output,
    width: processed.width,
    height: processed.height,
  });
  if (!savedId) return error("Could not save the image.", 500);
  return json(
    { id: savedId, metadataStripped: true, width: processed.width, height: processed.height },
    201,
  );
}
