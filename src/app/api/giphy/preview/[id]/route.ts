import { isResponse } from "@/lib/guard";
import { requireGiphyUser } from "@/lib/giphy-guard";
import { fetchGifPreview, giphyConfigured, sanitizeGifId } from "@/lib/giphy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireGiphyUser(request, { bucket: "media", userLimit: 180, ipLimit: 240 });
  if (isResponse(session)) return session;
  if (!giphyConfigured()) return new Response("GIF search is not configured.", { status: 503 });
  const id = sanitizeGifId((await context.params).id);
  if (!id) return new Response("Not found", { status: 404 });
  try {
    const media = await fetchGifPreview(id);
    if (!media) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(media.bytes), {
      headers: {
        "content-type": media.mime,
        "cache-control": "private, max-age=300",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response("GIF preview unavailable.", { status: 502 });
  }
}
