import { isResponse, requireUser } from "@/lib/guard";
import { giphyConfiguration } from "@/lib/giphy-config";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const config = giphyConfiguration(new URL(request.url).searchParams.get("platform"), process.env);
  return Response.json(config, { headers: { "cache-control": "private, no-store" } });
}
