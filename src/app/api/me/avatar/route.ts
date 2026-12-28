import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { processImage, readUploadedImage } from "@/lib/images";
import { clearAvatar, saveProcessedMedia } from "@/lib/avatars";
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

  const saved=await saveProcessedMedia({ownerId:session.user.id,bytes:processed.output,width:processed.width,height:processed.height,avatar:true});
  if(saved.full)return error("Image storage is full. Try again later.",507);
  if(!saved.id)return error("Could not save the profile picture.",500);
  const avatarId=saved.id;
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

  await clearAvatar(session.user.id);
  return json({ ok: true, avatarId: null, avatarUrl: null });
}
