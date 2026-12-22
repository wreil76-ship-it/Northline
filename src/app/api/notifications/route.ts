import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { markNotificationsRead, notificationInbox, notificationUnreadCount } from "@/lib/notifications";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  return new URL(request.url).searchParams.get("unread") === "1"
    ? json({ unread: await notificationUnreadCount(session.user.id) })
    : json(await notificationInbox(session.user.id));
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
  await markNotificationsRead(session.user.id, through);
  return json({ ok: true });
}
