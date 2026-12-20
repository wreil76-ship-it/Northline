import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { isProvinceCode } from "@/lib/provinces";
import { getFeed } from "@/lib/social";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const url = new URL(request.url);
  const tab = url.searchParams.get("tab") === "following" ? "following" : "latest";
  const province = url.searchParams.get("province") ?? "ALL";
  if (province !== "ALL" && !isProvinceCode(province)) return error("Unknown province filter.", 400);
  const posts = await getFeed({ viewer: session.user, tab, province });
  return json({ posts });
}
