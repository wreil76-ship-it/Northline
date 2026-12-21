import { isResponse, requireUser } from "@/lib/guard";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  // A Web SDK key is intended for use in the browser. Never fall back to a
  // legacy server credential or include user/account details in this response.
  const key = process.env.GIPHY_WEB_KEY?.trim() || null;
  return Response.json({ key }, { headers: { "cache-control": "private, no-store" } });
}
