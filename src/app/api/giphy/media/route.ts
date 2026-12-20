import { isResponse } from "@/lib/guard";
import { requireGiphyUser } from "@/lib/giphy-guard";
import { fetchAllowedMedia, giphyConfigured, isAllowedGiphyMediaUrl } from "@/lib/giphy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requireGiphyUser(request, { bucket: "media", userLimit: 180, ipLimit: 240 });
  if (isResponse(session)) return session;
  if (!giphyConfigured()) return new Response("GIF search is not configured.", { status: 503 });
  const raw = new URL(request.url).searchParams.get("url") ?? "";
  if (!raw || !isAllowedGiphyMediaUrl(raw)) {
    return new Response("That media URL is not allowed.", { status: 400 });
  }
  try {
    const media = await fetchAllowedMedia(raw);
    if (!media) return new Response("Not found", { status: 404 });
    return new Response(new Uint8Array(media.bytes), {
      headers: {
        "content-type": media.mime,
        "cache-control": "private, max-age=300",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response("GIF media unavailable.", { status: 502 });
  }
}
