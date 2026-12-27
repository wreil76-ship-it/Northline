import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { recordEngagement } from "@/lib/engagement";
import { engagementFeatures, type EngagementFeature } from "@/lib/engagement-types";

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (request.headers.get("sec-gpc")==="1" || request.headers.get("dnt")==="1") return json({ok:true});
  const body = await readJson(request);
  if (!body || Object.keys(body).length !== 3 || body.consented !== true ||
      (body.kind !== "visit" && body.kind !== "minute") ||
      !engagementFeatures.includes(body.feature as EngagementFeature)) return error("Invalid aggregate sample.",400);
  await recordEngagement(session.user.id,body.kind,body.feature as EngagementFeature);
  return json({ok:true});
}
