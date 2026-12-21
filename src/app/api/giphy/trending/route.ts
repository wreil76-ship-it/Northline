import { isResponse } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { requireGiphyUser } from "@/lib/giphy-guard";
import { giphyConfigured, listTrendingGifs, sanitizeOffset, unconfiguredPayload } from "@/lib/giphy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requireGiphyUser(request, { bucket: "list", userLimit: 30, ipLimit: 60 });
  if (isResponse(session)) return session;
  if (!giphyConfigured()) return json(unconfiguredPayload());
  try {
    const offset = sanitizeOffset(new URL(request.url).searchParams.get("offset"));
    const gifs = await listTrendingGifs(offset);
    return json({ configured: true, gifs });
  } catch {
    return error("GIF search is unavailable right now. Try again shortly.", 502);
  }
}
