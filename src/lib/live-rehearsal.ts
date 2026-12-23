import { withTransaction, type SqlQuery } from "./db";
import { isAdminUser } from "./admin";
import type { SessionRecord } from "./auth";

export const liveCategories = ["doxxing", "harassment", "threats", "impersonation", "spam", "other"] as const;
type Category = typeof liveCategories[number];
type Action = "approve" | "revoke" | "start" | "join" | "leave" | "stop" | "report";
type Config = { maxMinutes: number; viewers: number; daily: number; monthly: number; storageMonthly: number };

// A rehearsal only. Live provider integration is deliberately NOT enabled
// here or implemented by configuring arbitrary URLs/keys. Never expose this
// sandbox on Fly or another public deployment.
export function liveConfig(request: Request): Config | null {
  if (process.env.GIVER_LIVE_MODE !== "simulation" || process.env.FLY_APP_NAME || process.env.CURSOR_APP_ID) return null;
  try {
    // Next reconstructs its internal URL from the bind address (often 0.0.0.0).
    // Validate the actual loopback host header as well as the known peer hops.
    const host = request.headers.get("host") ?? "";
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/.test(host)) return null;
    const forwardedHost = request.headers.get("x-forwarded-host");
    if (forwardedHost && forwardedHost !== host) return null;
    // Do not trust forwarded host from a public intermediary.
    const hops = (request.headers.get("x-forwarded-for") ?? "").split(",").map(x => x.trim()).filter(Boolean);
    if (request.headers.has("fly-client-ip") || hops.some(x => !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(x))) return null;
    const int = (name: string, fallback: number, max: number) => {
      const raw = process.env[name];
      if (raw === undefined) return fallback;
      if (!/^[1-9][0-9]*$/.test(raw)) throw Error("invalid rehearsal limit");
      const n = Number(raw);
      if (!Number.isInteger(n) || n > max) throw Error("invalid rehearsal limit");
      return n;
    };
    return {
      maxMinutes: int("GIVER_LIVE_MAX_MINUTES", 10, 15),
      viewers: int("GIVER_LIVE_MAX_VIEWERS", 5, 10),
      daily: int("GIVER_LIVE_DAILY_MINUTES", 100, 300),
      monthly: int("GIVER_LIVE_MONTHLY_MINUTES", 1000, 3000),
      storageMonthly: int("GIVER_LIVE_MONTHLY_RECORDING_MINUTES", 200, 300),
    };
  } catch { return null; }
}

export class LiveError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
function ensure(ok: unknown, status: number, message: string): asserts ok {
  if (!ok) throw new LiveError(status, message);
}
function date(v: string | Date) { return new Date(v); }
function iso(v: string | Date) { return date(v).toISOString(); }
type Stream = {
  id: string; broadcaster_id: string; title: string; started_at: Date | string;
  expires_at: Date | string; viewer_limit: number;
};
const uuid = (v: unknown): v is string => typeof v === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);

type RehearsalAdapter = {
  readonly mode: "simulation";
  start(stream: string): { live: true };
  stop(stream: string): { live: false };
  watch(stream: string, expiry: Date): { simulated: true; expiresAt: string };
};
// Contract for the zero-cost provider. No network calls, credentials, URLs or
// actual playback. An external provider must NOT be substituted without a
// separately designed provider-side enforced metering and expiry layer.
const simulate: RehearsalAdapter = {
  mode: "simulation",
  start: () => ({ live: true }),
  stop: () => ({ live: false }),
  watch: (_stream, expiry) => ({ simulated: true, expiresAt: expiry.toISOString() }),
};

const blocked = (a: string, b: string) => `exists (select 1 from blocks where
  (blocker_id = ${a} and blocked_id = ${b}) or (blocker_id = ${b} and blocked_id = ${a}))`;

async function atomic<T>(session: SessionRecord, run: (query: SqlQuery, now: Date, user: string) => Promise<T>) {
  return withTransaction(async query => {
    // Global lock protects seat acquisition, grants, arbitrary concurrent
    // starts and day/month reserves across all database connections.
    ensure((await query("select id from live_gate where id=1 for update")).length===1,503,"Rehearsal lock unavailable.");
    const [nowRow] = await query<{ now: Date | string }>("select clock_timestamp() as now");
    const now = date(nowRow.now);
    const user = session.user.id;
    // Validate session against the database again inside the same transaction.
    const [active] = await query("select s.id from sessions s join users u on u.id=s.user_id where s.id=$1 and s.user_id=$2 and s.revoked_at is null and not u.suspended", [session.sessionId, user]);
    ensure(active, 401, "Sign in to continue.");
    // End expired/ineligible broadcasts and revoke leases before any action.
    await query(`update live_streams s set ended_at=$1,
       end_reason=case when expires_at <= $1 then 'expired' else 'ineligible' end
       where ended_at is null and (expires_at <= $1 or not exists
       (select 1 from users u join live_approvals a on a.broadcaster_id=u.id
       where u.id=s.broadcaster_id and not u.suspended and u.visibility='public'))`, [now]);
    await query(`delete from live_leases l using live_streams s
      where l.stream_id=s.id and (l.expires_at <= $1 or s.ended_at is not null
      or not exists (select 1 from sessions x join users u on u.id=x.user_id
        where x.id=l.session_id and x.user_id=l.viewer_id and x.revoked_at is null and not u.suspended)
      or ${blocked("s.broadcaster_id", "l.viewer_id")}
      or exists (select 1 from mutes where muter_id=l.viewer_id and muted_id=s.broadcaster_id))`, [now]);
    // No playback history is stored. Rehearsal metadata and reports expire
    // after 30 days; reserves survive account deletion and last 90 days.
    await query("delete from live_streams where ended_at < $1::timestamptz - interval '30 days'", [now]);
    await query("delete from live_reservations where day < to_char(($1::timestamptz at time zone 'UTC') - interval '90 days', 'YYYY-MM-DD')", [now]);
    return run(query, now, user);
  });
}

async function budget(query: SqlQuery, now: Date) {
  const day = now.toISOString().slice(0, 10); const month = day.slice(0, 7);
  const [row] = await query<{ day: number; month: number; storage: number }>(
    `select coalesce(sum(case when day=$1 then delivery_minutes else 0 end),0)::integer as day,
      coalesce(sum(delivery_minutes),0)::integer as month,
      coalesce(sum(recording_minutes),0)::integer as storage
      from live_reservations where month=$2`, [day, month]);
  return { day: Number(row.day), month: Number(row.month), storage: Number(row.storage) };
}
async function eligible(query: SqlQuery, now: Date, id: string, user: string) {
  const [stream] = await query<Stream>(`select s.* from live_streams s join users u on u.id=s.broadcaster_id
    where s.id=$1 and s.ended_at is null and s.expires_at > $2 and not u.suspended and u.visibility='public'
      and not ${blocked("s.broadcaster_id","$3")}
      and not exists (select 1 from mutes where muter_id=$3 and muted_id=s.broadcaster_id)`, [id, now, user]);
  ensure(stream, 404, "Broadcast unavailable.");
  return stream;
}

export async function liveStatus(session: SessionRecord, config: Config) {
  const admin = await isAdminUser(session.user);
  const staff = admin || session.user.role === "moderator";
  return atomic(session, async (query, now, user) => {
    const [approval] = await query("select broadcaster_id from live_approvals where broadcaster_id=$1", [user]);
    const streams = await query<{ id: string; broadcaster_id: string; handle: string; title: string;
      expires_at: string | Date; viewer_limit: number; viewer_count: number; watching: boolean }>(`
      select s.id, s.broadcaster_id, u.handle, s.title, s.expires_at, s.viewer_limit,
        (select count(*)::integer from live_leases where stream_id=s.id and expires_at > $2) as viewer_count,
        exists (select 1 from live_leases where stream_id=s.id and session_id=$3 and expires_at > $2) as watching
      from live_streams s join users u on u.id=s.broadcaster_id
      where s.ended_at is null and s.expires_at > $2 and not u.suspended and u.visibility='public'
      and not ${blocked("s.broadcaster_id","$1")}
      and not exists (select 1 from mutes where muter_id=$1 and muted_id=s.broadcaster_id)
      order by s.started_at desc limit 1`, [user, now, session.sessionId]);
    // Staff queue includes hidden-from-viewer broadcasts for intervention only.
    const moderation = staff ? await query<{ id: string; handle: string; title: string; report_count: number }>(`
      select s.id, u.handle, s.title, (select count(*)::integer from live_reports where stream_id=s.id) as report_count
      from live_streams s join users u on u.id=s.broadcaster_id
      where s.ended_at is null order by report_count desc limit 1`) : [];
    return {
      available: true as const, mode: simulate.mode, canApprove: admin, canModerate: staff,
      approved: Boolean(approval), limits: { maxMinutes: config.maxMinutes, viewerLimit: config.viewers },
      streams: streams.map(s => ({ id: s.id, handle: s.handle, title: s.title,
        expiresAt: iso(s.expires_at), isMine: s.broadcaster_id===user,
        viewerCount: Number(s.viewer_count), viewerLimit: Number(s.viewer_limit), watching: s.watching })),
      moderation: moderation.map(s => ({ id: s.id, handle: s.handle, title: s.title, reportCount: Number(s.report_count) })),
      ...(admin ? { reserves: { ...await budget(query, now), dailyLimit: config.daily, monthlyLimit: config.monthly,
        storageMonthlyLimit: config.storageMonthly } } : {}),
    };
  });
}

export async function liveAction(session: SessionRecord, config: Config, body: Record<string, unknown> | null) {
  ensure(body && typeof body.action==="string", 400, "Invalid action.");
  const action = body.action as Action;
  const admin = await isAdminUser(session.user);
  const staff = admin || session.user.role === "moderator";
  return atomic(session, async (query, now, user) => {
    if (action === "approve" || action === "revoke") {
      ensure(admin, 403, "Owner access required.");
      ensure(typeof body.handle === "string" && /^[a-z0-9_.]{3,20}$/.test(body.handle), 400, "Enter the exact member handle.");
      const [target] = await query<{ id: string; suspended: boolean; visibility: string }>("select id, suspended, visibility from users where handle=$1", [body.handle]);
      ensure(target, 404, "Member unavailable.");
      if (action === "approve") {
        ensure(!target.suspended && target.visibility==="public", 409, "Member must be active with a public profile.");
        await query("insert into live_approvals(broadcaster_id,approved_by) values($1,$2) on conflict do nothing", [target.id, user]);
      } else {
        await query("delete from live_approvals where broadcaster_id=$1", [target.id]);
        await query("update live_streams set ended_at=$1,ended_by=$2,end_reason='revoked' where broadcaster_id=$3 and ended_at is null",[now,user,target.id]);
        await query("delete from live_leases where stream_id in (select id from live_streams where broadcaster_id=$1)",[target.id]);
      }
      return { ok:true };
    }
    if (action === "start") {
      const [grant] = await query("select a.broadcaster_id from live_approvals a join users u on u.id=a.broadcaster_id where a.broadcaster_id=$1 and not u.suspended and u.visibility='public'",[user]);
      ensure(grant,403,"Owner approval is required to broadcast.");
      const title = typeof body.title==="string" ? body.title.trim() : "";
      ensure(title.length>=3 && title.length<=80 && !/[\p{Cc}\p{Cf}]/u.test(title),400,"Enter a title of 3–80 characters.");
      const minutes = body.minutes;
      ensure(typeof minutes==="number" && Number.isInteger(minutes) && minutes>=1 && minutes<=config.maxMinutes,400,"Invalid duration.");
      const expires = new Date(now.getTime()+minutes*60_000);
      // Reserve full stream capacity up front. No session may cross the UTC
      // boundary, thus no ambiguous allocation to next day or next month.
      ensure(expires.toISOString().slice(0,10)===now.toISOString().slice(0,10),409,"Please wait until the next UTC day to start.");
      const [open] = await query("select id from live_streams where ended_at is null limit 1");
      ensure(!open,409,"Only one rehearsal can run at a time.");
      const reserve = minutes*config.viewers;
      const spent = await budget(query,now);
      ensure(spent.day+reserve<=config.daily && spent.month+reserve<=config.monthly &&
        spent.storage+minutes<=config.storageMonthly,429,"The rehearsal has reached its reserved minute limit.");
      const [stream] = await query<{ id: string }>("insert into live_streams(broadcaster_id,title,started_at,expires_at,viewer_limit) values($1,$2,$3,$4,$5) returning id",[user,title,now,expires,config.viewers]);
      await query("insert into live_reservations(stream_id,day,month,delivery_minutes,recording_minutes) values($1,$2,$3,$4,$5)",[stream.id,now.toISOString().slice(0,10),now.toISOString().slice(0,7),reserve,minutes]);
      simulate.start(stream.id);
      return { ok:true, streamId:stream.id };
    }
    ensure(uuid(body.streamId),400,"Invalid broadcast.");
    const id=body.streamId;
    if (action==="stop") {
      const [stream] = await query<{ broadcaster_id: string }>("select broadcaster_id from live_streams where id=$1 and ended_at is null",[id]);
      ensure(stream && (staff || stream.broadcaster_id===user),404,"Broadcast unavailable.");
      await query("update live_streams set ended_at=$1,ended_by=$2,end_reason=$3 where id=$4",[now,user,stream.broadcaster_id===user?"owner":"moderator",id]);
      await query("delete from live_leases where stream_id=$1",[id]);
      simulate.stop(id);
      return {ok:true};
    }
    if (action==="leave") {
      await query("delete from live_leases where stream_id=$1 and viewer_id=$2 and session_id=$3",[id,user,session.sessionId]);
      return {ok:true};
    }
    const stream=await eligible(query,now,id,user);
    if (action==="report") {
      ensure(stream.broadcaster_id!==user,400,"You cannot report your own broadcast.");
      ensure(typeof body.category==="string" && liveCategories.includes(body.category as Category),400,"Invalid report category.");
      await query("insert into live_reports(stream_id,reporter_id,category) values($1,$2,$3) on conflict do nothing",[id,user,body.category]);
      return {ok:true};
    }
    ensure(action==="join",400,"Invalid action.");
    ensure(stream.broadcaster_id!==user,409,"You are already the broadcaster.");
    const [existing]=await query<{ session_id: string }>("select session_id from live_leases where stream_id=$1 and viewer_id=$2",[id,user]);
    ensure(!existing || existing.session_id===session.sessionId,409,"A different signed-in device holds your seat.");
    if (!existing) {
      const [count]=await query<{ n: number }>("select count(*)::integer as n from live_leases where stream_id=$1",[id]);
      ensure(Number(count.n)<stream.viewer_limit,409,"This rehearsal is at capacity.");
    }
    const expiry=new Date(Math.min(date(stream.expires_at).getTime(),now.getTime()+30_000));
    await query(`insert into live_leases(stream_id,viewer_id,session_id,expires_at) values($1,$2,$3,$4)
      on conflict (stream_id,viewer_id) do update set expires_at=excluded.expires_at`,[id,user,session.sessionId,expiry]);
    return {ok:true,watch:simulate.watch(id,expiry)};
  });
}
