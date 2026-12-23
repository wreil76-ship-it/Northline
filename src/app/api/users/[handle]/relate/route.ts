import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne, withTransaction } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { normalizeHandle } from "@/lib/text";
import { blockedEitherWay } from "@/lib/social";
import { socialRateResponse } from "@/lib/social-abuse";

export async function POST(request: Request, context: { params: Promise<{ handle: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const handle = normalizeHandle((await context.params).handle);
  const body = await readJson(request);
  const action = body?.action;
  const target = await sqlOne<{ id: string; visibility: string; suspended: boolean }>(
    "select id, visibility, suspended from users where handle = $1",
    [handle],
  );
  if (!target || target.suspended) return error("Account not found.", 404);
  if (target.id === session.user.id) return error("You cannot do that to your own account.", 400);

  if (action === "follow") {
    if (await blockedEitherWay(session.user.id, target.id)) return error("Account not found.", 404);
    const limited = await socialRateResponse(session.user, "follow", target.id);
    if (limited) return limited;
    const status = target.visibility === "approved" ? "pending" : "accepted";
    const result = await sqlOne<{ status: "accepted" | "pending" }>(
      `insert into follows (follower_id, followee_id, status) values ($1, $2, $3)
       on conflict (follower_id, followee_id) do update set status =
         case when follows.status = 'accepted' then 'accepted' else excluded.status end
       returning status`,
      [session.user.id, target.id, status],
    );
    return result ? json(result) : error("Could not follow this account.", 500);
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
    const pending = await sqlOne(
      "select 1 from follows where follower_id = $1 and followee_id = $2 and status = 'pending'",
      [target.id, session.user.id],
    );
    if (!pending) return error("No pending request.", 404);
    if (action === "approve") {
      await sql("update follows set status = 'accepted' where follower_id = $1 and followee_id = $2", [
        target.id,
        session.user.id,
      ]);
    } else {
      await sql("delete from follows where follower_id = $1 and followee_id = $2", [target.id, session.user.id]);
    }
    return json({ ok: true });
  }
  return error("Unknown action.", 400);
}
