import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { markNotificationsRead, notificationInbox, notificationUnreadCount } from "@/lib/notifications";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const params = new URL(request.url).searchParams;
  // Older iPhone builds require every notification to carry a post ID.
  // They keep the follower read cursor untouched until a compatible client reads it.
  const includeFollowers = params.get("followers") === "1";
  const includeRadar = params.get("radar") === "1";
  return params.get("unread") === "1"
    ? json({ unread: await notificationUnreadCount(session.user.id, includeFollowers, includeRadar) })
    : json(await notificationInbox(session.user.id, includeFollowers, includeRadar));
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const through = (await readJson(request))?.through;
  if (typeof through !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(through)) {
    return error("Refresh notifications and try again.", 400);
  }
  const instant = new Date(through);
  if (!Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 23) !== through.slice(0, 23)) {
    return error("Refresh notifications and try again.", 400);
  }
  await markNotificationsRead(session.user.id, through, new URL(request.url).searchParams.get("followers") === "1", new URL(request.url).searchParams.get("radar") === "1");
  return json({ ok: true });
}
