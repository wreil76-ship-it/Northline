import { agePolicyEnabled } from "@/lib/age-policy";
import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { youthReviewChange, youthReviewQueue } from "@/lib/youth-feed";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export async function GET(request: Request) {
  if (!agePolicyEnabled()) return error("This feature is unavailable.", 404);
  const session = await requireUser(request, { reportReviewer: true });
  if (isResponse(session)) return session;
  return json({ posts: await youthReviewQueue(session.user.id) });
}
export async function POST(request: Request) {
  if (!agePolicyEnabled()) return error("This feature is unavailable.", 404);
  const session = await requireUser(request, { reportReviewer: true, mutate: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  if (typeof body?.id !== "string" || !uuid.test(body.id) || typeof body.action !== "string" || !["approve","revoke"].includes(body.action))
    return error("Choose an eligible post and action.", 400);
  if (body.action === "approve" && (body.confirmReviewed !== true || typeof body.digest !== "string" || !/^[a-f0-9]{64}$/.test(body.digest)))
    return error("Review the exact post and confirm its suitability first.", 400);
  if (!await youthReviewChange(session.user.id, body.id, body.action as "approve" | "revoke", typeof body.digest === "string" ? body.digest : ""))
    return error("The post changed or cannot be included in the youth feed.", 409);
  return json({ ok: true });
}
