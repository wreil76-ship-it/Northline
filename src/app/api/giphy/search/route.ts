import { isResponse } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { requireGiphyUser } from "@/lib/giphy-guard";
import { giphyConfigured, sanitizeGifQuery, sanitizeOffset, searchGifs, unconfiguredPayload } from "@/lib/giphy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requireGiphyUser(request, { bucket: "list", userLimit: 30, ipLimit: 60 });
  if (isResponse(session)) return session;
  if (!giphyConfigured()) return json(unconfiguredPayload());
  const url = new URL(request.url);
  const q = sanitizeGifQuery(url.searchParams.get("q"));
  if (!q) return json({ configured: true, gifs: [] });
  try {
    const offset = sanitizeOffset(url.searchParams.get("offset"));
    const gifs = await searchGifs(q, offset);
    return json({ configured: true, gifs, query: q });
  } catch {
    return error("GIF search is unavailable right now. Try again shortly.", 502);
  }
}
