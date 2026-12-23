import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne, withTransaction } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { normalizeHandle } from "@/lib/text";
import { scheduleNativePush } from "@/lib/native-push";
import { blockedEitherWay } from "@/lib/social";
import { socialRateResponse } from "@/lib/social-abuse";
import { adultContactSql } from "@/lib/age-policy";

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

  if (action === "follow") {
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
          select 1 from blocks b where (b.blocker_id = $1 and b.blocked_id = $2) or (b.blocker_id = $2 and b.blocked_id = $1))`, pair);
      if (!valid.length) return null;
      const previous = await query<{ status: "accepted" | "pending" }>("select status from follows where follower_id = $1 and followee_id = $2", pair);
      const [row] = await query<{ status: "accepted" | "pending" }>(
        `insert into follows (follower_id, followee_id, status)
         select $1, u.id, case when u.visibility = 'approved' then 'pending' else 'accepted' end from users u where u.id = $2
         on conflict (follower_id, followee_id) do update set status =
           case when follows.status = 'accepted' then 'accepted' else excluded.status end returning status`, pair);
      return row ? { status: row.status, newFollow: row.status === "accepted" && previous[0]?.status !== "accepted" } : null;
    });
    if (result?.newFollow) scheduleNativePush({ kind: "follower", actorId: session.user.id, recipientId: target.id });
    return result ? json({ status: result.status }) : error("Account not found.", 404);
  }
  if (action === "unfollow") {
    await sql("delete from follows where follower_id = $1 and followee_id = $2", [session.user.id, target.id]);
    return json({ status: null });
  }
  if (action === "mute") {
    await sql("insert into mutes (muter_id, muted_id) values ($1, $2) on conflict do nothing", [
      session.user.id,
      target.id,
    ]);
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
    if (action === "approve" && !await sqlOne("select 1 from users u where id=$1 and " + adultContactSql("u"), [target.id])) return error("Account not found.", 404);
    const pending = await sqlOne(
      "select 1 from follows where follower_id = $1 and followee_id = $2 and status = 'pending'",
      [target.id, session.user.id],
    );
    if (!pending) return error("No pending request.", 404);
    if (action === "approve") {
      const approved = await sql("update follows set status = 'accepted' where follower_id = $1 and followee_id = $2 and status = 'pending' returning follower_id", [
        target.id,
        session.user.id,
      ]);
      if (approved.length) scheduleNativePush({ kind: "follower", actorId: target.id, recipientId: session.user.id });
    } else {
      await sql("delete from follows where follower_id = $1 and followee_id = $2", [target.id, session.user.id]);
    }
    return json({ ok: true });
  }
  return error("Unknown action.", 400);
}
