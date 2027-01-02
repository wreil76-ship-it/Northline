import { isResponse, requireUser } from "@/lib/guard";
import { createOwnInviteLink, ownInviteSummary } from "@/lib/member-invites";
import { error, json } from "@/lib/http";
import { hashToken } from "@/lib/crypto";
import { hitRateLimit } from "@/lib/rate-limit";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  return json(await ownInviteSummary(session.user.id));
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit("invite-link:"+hashToken(session.user.id), 8, 60_000)) {
    return error("Too many requests. Try again shortly.",429);
  }
  // No target account, code or inviter supplied by the caller is used.
  const summary = await createOwnInviteLink(session.user.id);
  return summary ? json(summary) : error("Invite links are unavailable for this account.",403);
}
