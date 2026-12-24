import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne, withTransaction, type SqlQuery } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { normalizeHandle } from "@/lib/text";
import { scheduleNativePush } from "@/lib/native-push";
import { blockedEitherWay } from "@/lib/social";
import { socialRateResponse } from "@/lib/social-abuse";
import { adultContactSql } from "@/lib/age-policy";
import { randomUUID } from "node:crypto";
import { hashToken } from "@/lib/crypto";

// Call only while ordered member-pair locks are held and the relationship
// has just become accepted. Store a hashed 24-hour anti-spam marker in the
// existing short-lived rate event store; unfollow removes the actual alert.
async function recordFollowerAlert(query: SqlQuery, followerId: string, followeeId: string) {
  const bucket = "follower-alert:" + hashToken(followerId + ":" + followeeId);
  const recent = await query("select 1 from rate_events where bucket = $1 and created_at > now() - interval '1 day' limit 1", [bucket]);
  if (recent.length) return null;
  const [row] = await query<{ alert: string }>(`update follows set alerted_at = now(), alert_id = $3
    where follower_id = $1 and followee_id = $2 and status = 'accepted' and alerted_at is null
    returning to_char(alerted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as alert`, [followerId, followeeId, randomUUID()]);
  if (!row) return null;
  await query("insert into rate_events (bucket, created_at) values ($1, now())", [bucket]);
  return row.alert;
}

export async function POST(request: Request, context: { params: Promise<{ handle: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const handle = normalizeHandle((await context.params).handle);
  const body = await readJson(request);
  const action = body?.action;
  const target = await sqlOne<{ id: string; visibility: string; suspended: boolean }>(
    `select id, visibility, suspended from users u where handle = $1 and ${adultContactSql("u")}`,
    [handle],
  );
  if (!target || target.suspended) return error("Account not found.", 404);
  if (target.id === session.user.id) return error("You cannot do that to your own account.", 400);

  if (action === "radar-on" || action === "radar-off") {
    const enabled = action === "radar-on";
    const changed = await withTransaction(async (query) => {
      const pair = [session.user.id, target.id];
      await query("select id from users where id in ($1, $2) order by id for update", pair);
      const rows = await query(`update follows f set radar_since = case when $3::boolean then coalesce(f.radar_since, clock_timestamp()) else null end
        from users actor, users recipient where f.follower_id = $1 and f.followee_id = $2 and f.status = 'accepted'
        and actor.id = f.followee_id and recipient.id = f.follower_id
        and not actor.suspended and not recipient.suspended and ${adultContactSql("actor")} and ${adultContactSql("recipient")}
        and not exists (select 1 from blocks b where (b.blocker_id = $1 and b.blocked_id = $2) or (b.blocker_id = $2 and b.blocked_id = $1))
        and (not $3::boolean or not exists (select 1 from mutes m where m.muter_id = $1 and m.muted_id = $2))
        returning f.follower_id`, [...pair, enabled]);
      return rows.length > 0;
    });
    return changed ? json({ radar: enabled }) : error("Follow this account and unmute them before enabling Radar.", 403);
  }

  if (action === "follow") {
    const notificationActorId = body?.notificationActorId;
    if (notificationActorId !== undefined && notificationActorId !== target.id) return error("Account not found.", 404);
    if (!await sqlOne("select 1 from users u where id=$1 and " + adultContactSql("u"), [target.id])) return error("Account not found.", 404);
    if (await blockedEitherWay(session.user.id, target.id)) return error("Account not found.", 404);
    const limited = await socialRateResponse(session.user, "follow", target.id);
    if (limited) return limited;
    // Only a genuine new follow or pending -> accepted transition can push.
    const result = await withTransaction(async query => {
      const pair = [session.user.id, target.id];
      await query("select id from users where id in ($1, $2) order by id for update", pair);
      const valid = await query(`select 1 from users actor, users recipient where actor.id = $1 and recipient.id = $2
        and not actor.suspended and not recipient.suspended and ${adultContactSql("actor")} and ${adultContactSql("recipient")} and not exists (
          select 1 from blocks b where (b.blocker_id = $1 and b.blocked_id = $2) or (b.blocker_id = $2 and b.blocked_id = $1))
        and (not $3::boolean or not exists (select 1 from mutes m where m.muter_id = $1 and m.muted_id = $2))`, [...pair, notificationActorId !== undefined]);
      if (!valid.length) return null;
      const previous = await query<{ status: "accepted" | "pending" }>("select status from follows where follower_id = $1 and followee_id = $2", pair);
      const [row] = await query<{ status: "accepted" | "pending" }>(
        `insert into follows (follower_id, followee_id, status)
         select $1, u.id, case when u.visibility = 'approved' then 'pending' else 'accepted' end from users u where u.id = $2
         on conflict (follower_id, followee_id) do update set status =
           case when follows.status = 'accepted' then 'accepted' else excluded.status end returning status`, pair);
      const alert = row?.status === "accepted" && previous[0]?.status !== "accepted"
        ? await recordFollowerAlert(query, session.user.id, target.id) : null;
      return row ? { status: row.status, alert } : null;
    });
    if (result?.alert) scheduleNativePush({ kind: "follower", actorId: session.user.id, recipientId: target.id, alert: result.alert });
    return result ? json({ status: result.status }) : error("Account not found.", 404);
  }
  if (action === "unfollow") {
    await sql("delete from follows where follower_id = $1 and followee_id = $2", [session.user.id, target.id]);
    return json({ status: null });
  }
  if (action === "mute") {
    await withTransaction(async query => {
      const pair = [session.user.id, target.id];
      await query("select id from users where id in ($1, $2) order by id for update", pair);
      await query("insert into mutes (muter_id, muted_id) values ($1, $2) on conflict do nothing", pair);
      await query("update follows set radar_since = null where follower_id = $1 and followee_id = $2", pair);
    });
    return json({ muted: true });
  }
  if (action === "unmute") {
    await sql("delete from mutes where muter_id = $1 and muted_id = $2", [session.user.id, target.id]);
    return json({ muted: false });
  }
  if (action === "block") {
    await withTransaction(async (query) => {
      const pair = [session.user.id, target.id];
      await query("select id from users where id in ($1, $2) order by id for update", pair);
      await query("insert into blocks (blocker_id, blocked_id) values ($1, $2) on conflict do nothing", pair);
      await query("delete from follows where (follower_id = $1 and followee_id = $2) or (follower_id = $2 and followee_id = $1)", pair);
      await query("delete from mutes where muter_id = $1 and muted_id = $2", pair);
    });
    return json({ blocked: true });
  }
  if (action === "unblock") {
    await sql("delete from blocks where blocker_id = $1 and blocked_id = $2", [session.user.id, target.id]);
    return json({ blocked: false });
  }
  if (action === "approve" || action === "deny") {
    const result = await withTransaction(async query => {
      const pair = [target.id, session.user.id];
      await query("select id from users where id in ($1, $2) order by id for update", pair);
      if (action === "deny") {
        const deleted = await query("delete from follows where follower_id = $1 and followee_id = $2 and status = 'pending' returning follower_id", pair);
        return deleted.length ? { alert: null } : null;
      }
      const eligible = await query(`select 1 from users actor, users recipient where actor.id = $1 and recipient.id = $2
        and not actor.suspended and not recipient.suspended and ${adultContactSql("actor")} and ${adultContactSql("recipient")}
        and not exists (select 1 from blocks b where (b.blocker_id = $1 and b.blocked_id = $2)
                       or (b.blocker_id = $2 and b.blocked_id = $1))`, pair);
      if (!eligible.length) return null;
      const accepted = await query("update follows set status = 'accepted' where follower_id = $1 and followee_id = $2 and status = 'pending' returning follower_id", pair);
      return accepted.length ? { alert: await recordFollowerAlert(query, target.id, session.user.id) } : null;
    });
    if (!result) return error("No pending request.", 404);
    if (result.alert) scheduleNativePush({ kind: "follower", actorId: target.id, recipientId: session.user.id, alert: result.alert });
    return json({ ok: true });
  }
  return error("Unknown action.", 400);
}
