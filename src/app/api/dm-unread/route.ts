import { dmUnreadCount } from "@/lib/direct-messages";
import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  return json({ unreadConversations: await dmUnreadCount(session.user.id) });
}
