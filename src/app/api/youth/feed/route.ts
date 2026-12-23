import { agePolicyEnabled, ownAgePolicy } from "@/lib/age-policy";
import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { youthFeed } from "@/lib/youth-feed";
export async function GET(request: Request) {
  if (!agePolicyEnabled()) return error("This feature is unavailable.", 404);
  const session = await requireUser(request, { youthFeed: true });
  if (isResponse(session)) return session;
  if (ownAgePolicy(session.user).access !== "teen") return error("This feature is unavailable.", 404);
  return json({ posts: await youthFeed(session.user.id) });
}
