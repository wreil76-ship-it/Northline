import { sql, sqlOne } from "./db";
import { hashToken, newToken } from "./crypto";
import { applyCsrfCookie, applySessionCookie, json, readCookie, SESSION_COOKIE } from "./http";
import { NextResponse } from "next/server";

export type SessionUser = {
  id: string;
  handle: string;
  display_name: string;
  email: string;
  bio: string;
  province: string | null;
  role: "user" | "moderator";
  avatar_color: string;
  visibility: "public" | "approved";
  hide_follow_lists: boolean;
  search_indexable: boolean;
  mention_policy: "everyone" | "following" | "mentioned";
  reply_policy: "everyone" | "following" | "mentioned";
  suspended: boolean;
  warning_note: string | null;
  created_at: string;
};

export type SessionRecord = {
  sessionId: string;
  user: SessionUser;
};

const USER_COLUMNS = `
  u.id, u.handle, u.display_name, u.email, u.bio, u.province, u.role, u.avatar_color,
  u.visibility, u.hide_follow_lists, u.search_indexable, u.mention_policy, u.reply_policy,
  u.suspended, u.warning_note, u.created_at
`;

export async function getSession(request: Request): Promise<SessionRecord | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await sqlOne<SessionUser & { session_id: string }>(
    `select s.id as session_id, ${USER_COLUMNS}
     from sessions s
     join users u on u.id = s.user_id
     where s.token_hash = $1 and s.revoked_at is null`,
    [hashToken(token)],
  );
  if (!row || row.suspended) return null;
  await sql("update sessions set last_seen_at = now() where id = $1", [row.session_id]);
  const { session_id, ...user } = row;
  return { sessionId: session_id, user };
}

export async function createSession(userId: string, userAgent: string): Promise<string> {
  const token = newToken();
  await sql(
    "insert into sessions (user_id, token_hash, user_agent) values ($1, $2, $3)",
    [userId, hashToken(token), userAgent.slice(0, 240)],
  );
  return token;
}

export function sessionResponse(data: unknown, token: string, csrf: string): NextResponse {
  const response = json(data);
  applySessionCookie(response, token);
  applyCsrfCookie(response, csrf);
  return response;
}

export function publicUser(user: SessionUser) {
  return {
    id: user.id,
    handle: user.handle,
    displayName: user.display_name,
    email: user.email,
    bio: user.bio,
    province: user.province,
    role: user.role,
    avatarColor: user.avatar_color,
    visibility: user.visibility,
    hideFollowLists: user.hide_follow_lists,
    searchIndexable: user.search_indexable,
    mentionPolicy: user.mention_policy,
    replyPolicy: user.reply_policy,
    warningNote: user.warning_note,
    createdAt: user.created_at,
  };
}
