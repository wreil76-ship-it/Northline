import { sql, sqlOne, withTransaction } from "./db";
import type { DmPolicy } from "./dm-types";
import { hashToken, newToken } from "./crypto";
import { applyCsrfCookie, applySessionCookie, json, readCookie, SESSION_COOKIE } from "./http";
import { SESSION_IDLE_MS, SESSION_MAX_AGE_MS, sessionExpired } from "./limits";
import { avatarUrl } from "./avatar-url";
import { NextResponse } from "next/server";
import { ownAgePolicy, type AgeBand } from "./age-policy";

export type SessionUser = {
  id: string;
  handle: string;
  display_name: string;
  email: string;
  bio: string;
  province: string | null;
  role: "user" | "moderator";
  avatar_color: string;
  avatar_id: string | null;
  visibility: "public" | "approved";
  hide_follow_lists: boolean;
  search_indexable: boolean;
  mention_policy: "everyone" | "following" | "mentioned";
  reply_policy: "everyone" | "following" | "mentioned";
  dm_policy: DmPolicy;
  suspended: boolean;
  warning_note: string | null;
  created_at: string;
  founder_badge?: boolean;
  age_band?: AgeBand;
  age_declared_at?: string | null;
  age_gate_active?: boolean;
};

export type SessionRecord = {
  sessionId: string;
  user: SessionUser;
};

const USER_COLUMNS = `
  u.id, u.handle, u.display_name, u.email, u.bio, u.province, u.role, u.avatar_color, u.avatar_id,
  u.visibility, u.hide_follow_lists, u.search_indexable, u.mention_policy, u.reply_policy,
  u.dm_policy, u.suspended, u.warning_note, u.created_at, u.founder_badge, u.age_band, u.age_declared_at,
  exists (select 1 from adult_policy_latch) as age_gate_active
`;

export async function pruneExpiredSessions(): Promise<void> {
  const maxAgeSeconds = Math.floor(SESSION_MAX_AGE_MS / 1000);
  const idleSeconds = Math.floor(SESSION_IDLE_MS / 1000);
  await sql(
    `delete from sessions
     where revoked_at is not null
        or created_at < now() - ($1 || ' seconds')::interval
        or last_seen_at < now() - ($2 || ' seconds')::interval`,
    [String(maxAgeSeconds), String(idleSeconds)],
  );
}

export async function getSession(request: Request): Promise<SessionRecord | null> {
  return getSessionFromToken(readCookie(request, SESSION_COOKIE));
}

export async function getSessionFromCookies(): Promise<SessionRecord | null> {
  const { cookies } = await import("next/headers");
  const token = (await cookies()).get(SESSION_COOKIE)?.value ?? null;
  return getSessionFromToken(token);
}

async function getSessionFromToken(token: string | null): Promise<SessionRecord | null> {
  if (!token) return null;
  if (Math.random() < 0.05) await pruneExpiredSessions();
  const row = await sqlOne<SessionUser & { session_id: string; session_created_at: string; last_seen_at: string; refresh_due: boolean }>(
    `select s.id as session_id, s.created_at as session_created_at, s.last_seen_at,
       s.last_seen_at <= now() - interval '60 seconds' as refresh_due, ${USER_COLUMNS}
     from sessions s
     join users u on u.id = s.user_id
     where s.token_hash = $1 and s.revoked_at is null`,
    [hashToken(token)],
  );
  if (!row) return null;
  if (sessionExpired(row.session_created_at, row.last_seen_at) || row.suspended) {
    await sql("delete from sessions where id = $1", [row.session_id]);
    return null;
  }
  // Authentication, revocation, suspension and expiry are checked on every
  // request. Coalesce only the activity write: the persisted timestamp never
  // moves into the future or extends an idle session beyond the current rule.
  // The SQL predicate prevents simultaneous requests from writing repeatedly.
  if (row.refresh_due) {
    await sql(
      "update sessions set last_seen_at = now() where id = $1 and revoked_at is null and last_seen_at <= now() - interval '60 seconds'",
      [row.session_id],
    );
  }
  const { session_id, session_created_at: _created, last_seen_at: _seen, refresh_due: _refresh, ...user } = row;
  return { sessionId: session_id, user };
}

// A reset and a sign-in using an older password cannot race to mint an
// unrevoked session after password reset. Serialize against the user row.
export async function createPasswordSession(userId: string, expectedHash: string, userAgent: string): Promise<string | null> {
  await pruneExpiredSessions();
  const token = newToken();
  return withTransaction(async (query) => {
    const [user] = await query<{ password_hash: string }>("select password_hash from users where id = $1 and suspended = false for update", [userId]);
    if (!user || user.password_hash !== expectedHash) return null;
    await query("insert into sessions (user_id, token_hash, user_agent) values ($1, $2, $3)",
      [userId, hashToken(token), userAgent.slice(0, 240)]);
    return token;
  });
}

export function sessionResponse(data: unknown, token: string, csrf: string, request?: Request): NextResponse {
  const response = json(data);
  applySessionCookie(response, token, request);
  applyCsrfCookie(response, csrf, request);
  return response;
}

export function publicUser(user: SessionUser) {
  return {
    id: user.id,
    handle: user.handle,
    displayName: user.display_name,
    founderBadge: Boolean(user.founder_badge),
    email: user.email,
    bio: user.bio,
    province: user.province,
    role: user.role,
    avatarColor: user.avatar_color,
    avatarId: user.avatar_id,
    avatarUrl: avatarUrl(user.handle, user.avatar_id),
    visibility: user.visibility,
    hideFollowLists: user.hide_follow_lists,
    searchIndexable: user.search_indexable,
    mentionPolicy: user.mention_policy,
    replyPolicy: user.reply_policy,
    dmPolicy: user.dm_policy,
    warningNote: user.warning_note,
    createdAt: user.created_at,
    agePolicy: ownAgePolicy(user),
  };
}
