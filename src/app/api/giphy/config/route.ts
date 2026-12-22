import { isResponse, requireUser } from "@/lib/guard";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  if (new URL(request.url).searchParams.get("platform") === "ios") {
    return Response.json({
      pickerKey: process.env.GIPHY_IOS_PICKER_KEY?.trim() || null,
      feedKey: process.env.GIPHY_IOS_FEED_KEY?.trim() || null,
    }, { headers: { "cache-control": "private, no-store" } });
  }
  // A Web SDK key is intended for use in the browser. Never fall back to a
  // legacy server credential or include user/account details in this response.
  const key = process.env.GIPHY_WEB_KEY?.trim() || null;
  return Response.json({ key }, { headers: { "cache-control": "private, no-store" } });
}
