import { isAdminUser } from "@/lib/admin";
import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { markNotificationRead, markNotificationsRead, notificationInbox, notificationUnreadCount } from "@/lib/notifications";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const params = new URL(request.url).searchParams;
  // Older iPhone builds require every notification to carry a post ID.
  // They keep the follower read cursor untouched until a compatible client reads it.
  const includeFollowers = params.get("followers") === "1";
  const includeRadar = params.get("radar") === "1";
  const moderation = params.get("moderation") === "1";
  const reviewer = moderation && (session.user.role === "moderator" || await isAdminUser(session.user));
  return params.get("unread") === "1"
    ? json({ unread: await notificationUnreadCount(session.user.id, includeFollowers, includeRadar, moderation, reviewer) })
    : json(await notificationInbox(session.user.id, includeFollowers, includeRadar, moderation, reviewer));
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const input = await readJson(request);
  const params = new URL(request.url).searchParams;
  const followers = params.get("followers")==="1", radar = params.get("radar")==="1", moderation = params.get("moderation")==="1";
  const reviewer = moderation && (session.user.role==="moderator" || await isAdminUser(session.user));
  if (input?.readToken !== undefined) {
    if (input.through !== undefined || typeof input.readToken!=="string" || !/^[0-9a-f]{64}$/.test(input.readToken))
      return error("Refresh notifications and try again.",400);
    if (!await markNotificationRead(session.user.id,input.readToken,followers,radar,moderation,reviewer))
      return error("Notification unavailable.",404);
    return json({ok:true,unread:await notificationUnreadCount(session.user.id,followers,radar,moderation,reviewer)});
  }
  const through = input?.through;
  if (typeof through !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(through)) {
    return error("Refresh notifications and try again.", 400);
  }
  const instant = new Date(through);
  if (!Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 23) !== through.slice(0, 23)) {
    return error("Refresh notifications and try again.", 400);
  }
  await markNotificationsRead(session.user.id, through, followers, radar, moderation);
  return json({ ok: true });
}
