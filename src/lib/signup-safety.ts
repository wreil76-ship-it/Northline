import type { NextResponse } from "next/server";
import { hashToken, newToken } from "./crypto";
import { withTransaction, type SqlQuery } from "./db";
import { cookieSecure, readCookie } from "./http";

const COOKIE = "nl_signup_safety";
const MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

export function signupBrowserToken(request: Request): string | null {
  try {
    const token = readCookie(request, COOKIE);
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

export function applySignupBrowserCookie(response: NextResponse, token: string, request: Request) {
  response.cookies.set(COOKIE, token, {
    httpOnly: true,
    secure: cookieSecure(request),
    sameSite: "strict",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function browserLinkedToSuspension(query: SqlQuery, token: string | null): Promise<boolean> {
  if (!token) return false;
  const rows = await query(
    `select 1
     from signup_browser_links b
     join users u on u.id = b.user_id
     where b.token_hash = $1 and b.expires_at > now() and u.suspended
     limit 1 for share of u`,
    [hashToken(token)],
  );
  return rows.length > 0;
}

export async function linkSignupBrowser(query: SqlQuery, userId: string, token: string) {
  await query("delete from signup_browser_links where expires_at <= now()");
  await query(
    `insert into signup_browser_links (token_hash, user_id, expires_at)
     values ($1, $2, now() + ($3::integer * interval '1 second'))
     on conflict (token_hash, user_id) do update set expires_at = excluded.expires_at`,
    [hashToken(token), userId, MAX_AGE_SECONDS],
  );
}

export async function rememberSignupBrowser(response: NextResponse, request: Request, userId: string) {
  const token = signupBrowserToken(request) ?? newToken();
  await withTransaction((query) => linkSignupBrowser(query, userId, token));
  applySignupBrowserCookie(response, token, request);
}
