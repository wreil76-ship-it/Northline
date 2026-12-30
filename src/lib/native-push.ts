import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { connect, type ClientHttp2Session } from "node:http2";
import { after } from "next/server";
import { sql, sqlOne, withTransaction } from "./db";
import { SESSION_IDLE_MS, SESSION_MAX_AGE_MS } from "./limits";
import { allowedToReceive } from "./direct-messages";
import { adultContactSql } from "./age-policy";
import { cabinRootReplyOwnerSql } from "./reply-notification";

export type PushKind = "dm" | "reply" | "follower" | "radar";
type Environment = "production" | "sandbox";
export type PushOptions = Record<PushKind, boolean>;
export const OFF: PushOptions = { dm: false, reply: false, follower: false, radar: false };
const TOPIC = "ca.joingiver.app";
// The browser/native session cookie expires after 14 days even if the database
// permits a longer record; notification delivery must not outlive that cookie.
const sessionMax = Math.floor(Math.min(SESSION_MAX_AGE_MS, 14 * 24 * 60 * 60 * 1000) / 1000);
const sessionIdle = Math.floor(SESSION_IDLE_MS / 1000);
const active = (session: string, user: string) => `
  ${session}.revoked_at is null and not ${user}.suspended and ${adultContactSql(user)}
  and ${session}.created_at >= now() - (${sessionMax} * interval '1 second')
  and ${session}.last_seen_at >= now() - (${sessionIdle} * interval '1 second')`;
type Configuration = { team: string; keyId: string; key: KeyObject; environment: Environment; host: string };
let configMemo: Configuration | null | undefined;
export function pushConfiguration(): Configuration | null {
  if (configMemo !== undefined) return configMemo;
  configMemo = null;
  if (process.env.GIVER_APNS_ENABLED !== "1") return null;
  const team = process.env.GIVER_APNS_TEAM_ID ?? "";
  const keyId = process.env.GIVER_APNS_KEY_ID ?? "";
  const pem = process.env.GIVER_APNS_PRIVATE_KEY ?? "";
  const environment = process.env.GIVER_APNS_ENV;
  if (!/^[A-Z0-9]{10}$/.test(team) || !/^[A-Z0-9]{10}$/.test(keyId)
      || !pem || (environment !== "production" && environment !== "sandbox")) return null;
  try {
    const key = createPrivateKey(pem.replace(/\\n/g, "\n"));
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    configMemo = { team, keyId, key, environment, host: environment === "production" ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com" };
  } catch { /* no credential or error details in logs */ }
  return configMemo;
}
export function pushToken(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32,512}$/.test(value) && value.length % 2 === 0;
}
export function pushOptions(value: Record<string, unknown> | null): PushOptions | null {
  if (!value || typeof value.dm !== "boolean" || typeof value.reply !== "boolean" || typeof value.follower !== "boolean" || (value.radar !== undefined && typeof value.radar !== "boolean")) return null;
  return { dm: value.dm, reply: value.reply, follower: value.follower, radar: value.radar === true };
}
export function anyPush(options: PushOptions) { return options.dm || options.reply || options.follower || options.radar; }

export async function getPushPreferences(sessionId: string): Promise<PushOptions> {
  // Preserve actual settings when the provider is disabled or environment changes,
  // so the member can see and clear the last stored opt-in.
  return await sqlOne<PushOptions>("select dm, reply, follower, radar from native_push_devices where session_id = $1", [sessionId]) ?? OFF;
}
export async function clearPushPreferences(sessionId: string): Promise<void> {
  await sql("delete from native_push_devices where session_id = $1", [sessionId]);
}
export async function setPushPreferences(sessionId: string, memberId: string, token: string, options: PushOptions, env: Environment): Promise<boolean> {
  return withTransaction(async (query) => {
    // Lock member then session, matching the password-reset lock order.
    const member = await query("select id from users where id = $1 and not suspended for update", [memberId]);
    if (!member.length) return false;
    const sessions = await query(`select s.id from sessions s join users u on u.id = s.user_id
      where s.id = $1 and s.user_id = $2 and ${active("s", "u")} for update of s`, [sessionId, memberId]);
    if (!sessions.length) return false;
    // A token can be rebound from another expired/revoked session or the same member
    // (e.g. reinstallation). Never steal a token from another active account.
    await query(`delete from native_push_devices d using sessions s, users u
      where d.session_id = s.id and s.user_id = u.id and d.token = $1
      and s.id <> $2 and (s.user_id = $3 or not (${active("s", "u")}))`, [token, sessionId, memberId]);
    // The conflict checks and unique token protect against concurrent claims.
    // A token rotation deletes the previous binding only after validation.
    const activeDevices = await query<{ total: number }>(`select count(*)::int as total
      from native_push_devices d join sessions s on d.session_id = s.id join users u on u.id = s.user_id
      where u.id = $1 and s.id <> $2 and ${active("s", "u")}`, [memberId, sessionId]);
    if ((activeDevices[0]?.total ?? 0) >= 5) return false;
    const collision = await query("select 1 from native_push_devices where token = $1 and session_id <> $2", [token, sessionId]);
    if (collision.length) return false;
    await query(`insert into native_push_devices(session_id, token, environment, dm, reply, follower, radar)
      values ($1, $2, $3, $4, $5, $6, $7)
      on conflict (session_id) do update set token = excluded.token, environment = excluded.environment,
        dm = excluded.dm, reply = excluded.reply, follower = excluded.follower, radar = excluded.radar, updated_at = now()`,
    [sessionId, token, env, options.dm, options.reply, options.follower, options.radar]);
    return true;
  }).catch(() => false);
}

type Event = { kind: "dm"; id: string } | { kind: "reply"; id: string; recipientId: string } | { kind: "follower"; actorId: string; recipientId: string; alert: string } | { kind: "radar"; id: string; recipientId: string };
type Device = { session_id: string; token: string };
const notBlockedOrMuted = (viewer: string, actor: string) => `
  not exists (select 1 from blocks b where (b.blocker_id = ${viewer} and b.blocked_id = ${actor}) or (b.blocked_id = ${viewer} and b.blocker_id = ${actor}))
  and not exists (select 1 from mutes m where m.muter_id = ${viewer} and m.muted_id = ${actor})`;
const visible = (viewer: string, author: string, post: string) => `
  not ${author}.suspended and ${adultContactSql(author)} and not ${post}.hidden and not ${post}.removed
  and (${author}.visibility = 'public' or ${author}.id = ${viewer} or exists (
    select 1 from follows f where f.follower_id = ${viewer} and f.followee_id = ${author}.id and f.status = 'accepted'))
  and ${notBlockedOrMuted(viewer, `${author}.id`)}
  and not exists (select 1 from muted_keywords k where k.user_id = ${viewer} and position(lower(k.phrase) in lower(${post}.body)) > 0)`;

// At most the immediate comment author and (for a nested Cabin reply) the
// original thread author. The UNION de-duplicates them before delivery.
export async function eligibleReplyRecipients(replyId: string): Promise<string[]> {
  const recipients = await sql<{ recipient: string }>(`select distinct recipient.id as recipient
      from posts reply join posts parent on parent.id = reply.reply_to_id
      join users actor on actor.id = reply.author_id
      join lateral (
        select parent.author_id as id
        union select ${cabinRootReplyOwnerSql("reply", "parent")}
      ) candidate on true
      join users recipient on recipient.id = candidate.id
      where reply.id = $1 and recipient.id <> actor.id and not recipient.suspended and ${adultContactSql("recipient")}
      and reply.created_at > now() - interval '1 minute'
      and reply.created_at > recipient.notifications_seen_at
      and ${visible("recipient.id", "actor", "reply")}
      and (with recursive ancestors(id, reply_to_id, depth) as (
        select parent.id, parent.reply_to_id, 1
        union all
        select p.id, p.reply_to_id, ancestors.depth + 1 from ancestors join posts p on p.id = ancestors.reply_to_id
          where ancestors.depth < 64
      ) select bool_or(x.reply_to_id is null) and bool_and(${visible("recipient.id", "au", "ap")})
        from ancestors x join posts ap on ap.id = x.id join users au on au.id = ap.author_id)
      limit 2`, [replyId]);
  return recipients.map(r => r.recipient);
}

// Event IDs are minted by successful server-side actions, not supplied by a
// client. Resolve eligibility again at delivery time, including mute, block,
// unread, private reply ancestry, and suspension policies.
export async function eligibleRecipient(event: Event): Promise<string | null> {
  let result: { recipient: string } | null;
  if (event.kind === "dm") {
    result = await sqlOne<{ recipient: string }>(`select d.recipient_id as recipient from direct_messages d
      join users recipient on recipient.id = d.recipient_id join users actor on actor.id = d.sender_id
      where d.id = $1 and d.unread and not d.safety_quarantined and d.created_at > now() - interval '1 minute'
      and not recipient.suspended and not actor.suspended and ${adultContactSql("recipient")} and ${adultContactSql("actor")}
      and ${allowedToReceive("actor.id", "recipient")}
      and ${notBlockedOrMuted("recipient.id", "actor.id")}
      and not exists (select 1 from muted_keywords k where k.user_id = recipient.id and position(lower(k.phrase) in lower(d.body)) > 0)`, [event.id]);
  } else if (event.kind === "follower") {
    result = await sqlOne<{ recipient: string }>(`select f.followee_id as recipient from follows f
      join users recipient on recipient.id = f.followee_id join users actor on actor.id = f.follower_id
      where f.follower_id = $1 and f.followee_id = $2 and f.status = 'accepted'
      and f.alerted_at = $3::timestamptz and f.alerted_at > now() - interval '1 minute'
      and f.alerted_at > recipient.follower_notifications_seen_at
      and not recipient.suspended and not actor.suspended and ${adultContactSql("recipient")} and ${adultContactSql("actor")}
      and ${notBlockedOrMuted("recipient.id", "actor.id")}`, [event.actorId, event.recipientId, event.alert]);
  } else if (event.kind === "radar") {
    result = await sqlOne<{ recipient: string }>(`select recipient.id as recipient
      from posts p join users actor on actor.id = p.author_id
      join follows f on f.followee_id = actor.id join users recipient on recipient.id = f.follower_id
      where p.id = $1 and recipient.id = $2 and f.status = 'accepted'
        and f.radar_since is not null and p.created_at > f.radar_since and p.reply_to_id is null
        and p.created_at > now() - interval '1 minute' and p.created_at > recipient.radar_notifications_seen_at
        and not recipient.suspended and ${adultContactSql("recipient")} and ${visible("recipient.id", "actor", "p")}`, [event.id, event.recipientId]);
  } else {
    const eligible = await eligibleReplyRecipients(event.id);
    return eligible.includes(event.recipientId) ? event.recipientId : null;
  }
  return result?.recipient ?? null;
}
let authCache: { created: number; jwt: string } | undefined;
function providerToken(config: Configuration): string {
  const now = Math.floor(Date.now() / 1000);
  if (authCache && now >= authCache.created && now - authCache.created < 45 * 60) return authCache.jwt;
  const prefix = Buffer.from(JSON.stringify({ alg: "ES256", kid: config.keyId })).toString("base64url") + "." +
    Buffer.from(JSON.stringify({ iss: config.team, iat: now })).toString("base64url");
  const jwt = prefix + "." + sign("sha256", Buffer.from(prefix), { key: config.key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  authCache = { created: now, jwt };
  return jwt;
}
const pushBody = (kind: PushKind) => JSON.stringify({
  aps: { alert: { title: "Giv’er", body: kind === "dm" ? "You have a new message." :
    kind === "reply" ? "You have a new reply." : kind === "radar" ? "Someone on your radar has posted." : "You have a new follower." } },
  // No account ID, actor, post ID, profile name or message content.
  kind,
});
function sendOne(connection: ClientHttp2Session, config: Configuration, device: Device, kind: PushKind) {
  return new Promise<{ status: number; reason: string }>((resolve) => {
    let status = 0, response = "";
    let done = false;
    let stream: ReturnType<ClientHttp2Session["request"]> | undefined;
    const finish = (result: { status: number; reason: string }) => {
      if (done) return;
      done = true; clearTimeout(timer); resolve(result);
    };
    const timer = setTimeout(() => {
      stream?.close();
      finish({ status: 0, reason: "" });
    }, 4_000);
    try {
      stream = connection.request({
        ":method": "POST", ":path": "/3/device/" + device.token,
        authorization: "bearer " + providerToken(config),
        "apns-topic": TOPIC, "apns-push-type": "alert", "apns-priority": "10",
        "content-type": "application/json",
        // No queued delivery after logout, and coalesce floods per type.
        "apns-expiration": "0", "apns-collapse-id": "giver-" + kind,
      });
      stream.on("response", (headers) => { status = Number(headers[":status"]) || 0; });
      stream.on("data", (chunk: Buffer) => { if (response.length < 2048) response += chunk.toString("utf8"); });
      stream.on("end", () => {
        let reason = "";
        try { const raw: unknown = JSON.parse(response); if (raw && typeof raw === "object" && "reason" in raw && typeof raw.reason === "string") reason = raw.reason; } catch {}
        finish({ status, reason });
      });
      stream.on("error", () => finish({ status: 0, reason: "" }));
      stream.on("close", () => finish({ status, reason: "" }));
      stream.end(pushBody(kind));
    } catch { finish({ status: 0, reason: "" }); }
  });
}
async function dispatch(event: Event, config: Configuration): Promise<void> {
  const recipient = await eligibleRecipient(event);
  if (!recipient) return;
  // The kind is a fixed union, never arbitrary SQL. Atomically claim each
  // device at most once per 20 seconds across all kinds, including failures.
  const devices = await sql<Device>(`
    update native_push_devices d set last_attempt_at = now()
    from sessions s, users u
    where d.session_id = s.id and s.user_id = u.id and u.id = $1
      and ${active("s", "u")} and d.environment = $2 and d.${event.kind}
      and (d.last_attempt_at is null or d.last_attempt_at < now() - interval '20 seconds')
    returning d.session_id, d.token`, [recipient, config.environment]);
  if (!devices.length) return;
  const connection = connect(config.host);
  // Node HTTP/2 sockets can emit errors before any stream exists.
  connection.on("error", () => {});
  try {
    // Bound fan-out; registration is already limited per member.
    await Promise.all(devices.slice(0, 5).map(async device => {
      if (await eligibleRecipient(event) !== recipient) return;
      const current = await sqlOne(`select 1 from native_push_devices d join sessions s on s.id = d.session_id
        join users u on s.user_id = u.id where d.session_id = $1 and d.token = $2 and u.id = $3
        and d.${event.kind} and d.environment = $4 and ${active("s", "u")}`, [device.session_id, device.token, recipient, config.environment]);
      if (!current) return;
      const result = await sendOne(connection, config, device, event.kind);
      if (result.status === 410 || (result.status === 400 && result.reason === "BadDeviceToken")) {
        await sql("delete from native_push_devices where session_id = $1 and token = $2 and environment = $3", [device.session_id, device.token, config.environment]);
      }
    }));
  } finally {
    connection.destroy();
  }
}
// Best-effort delivery never delays or changes the result of the social action.
export function scheduleNativePush(event: Exclude<Event, { kind: "reply" }> | { kind: "reply"; id: string }): void {
  const config = pushConfiguration();
  if (!config) return;
  after(async () => {
    try {
      if (event.kind === "reply") {
        const recipients = await eligibleReplyRecipients(event.id);
        // At most two authors; per-device consent, throttle, current access
        // and the generic payload are still enforced by dispatch.
        await Promise.all(recipients.map(recipientId => dispatch({ ...event, recipientId }, config).catch(() => {})));
      } else await dispatch(event, config);
    } catch { /* no tokens/PII in logs */ }
  });
}

// Per-account Radar preferences are independent of per-device push consent.
// Use a bounded, best-effort fanout, rechecking each member and token at delivery.
// All eligible members still receive the derived in-app alert.
export function scheduleRadarPush(postId: string): void {
  const config = pushConfiguration();
  if (!config) return;
  after(async () => {
    try {
      const recipients = await sql<{ recipient: string }>(`select distinct f.follower_id as recipient
        from posts p join follows f on f.followee_id = p.author_id
        join sessions s on s.user_id = f.follower_id join native_push_devices d on d.session_id = s.id
        join users u on u.id = s.user_id join users actor on actor.id = p.author_id
        where p.id = $1 and p.reply_to_id is null and f.status = 'accepted' and f.radar_since is not null
          and p.created_at > f.radar_since and p.created_at > u.radar_notifications_seen_at
          and p.created_at > now() - interval '1 minute' and d.radar and d.environment = $2
          and ${active("s", "u")} and ${visible("u.id", "actor", "p")}
        order by recipient limit 200`, [postId, config.environment]);
      for (let i = 0; i < recipients.length; i += 20) {
        await Promise.all(recipients.slice(i, i+20).map(({recipient}) => dispatch({kind:"radar", id:postId, recipientId:recipient}, config).catch(() => {})));
      }
    } catch { /* never expose private content or tokens */ }
  });
}
