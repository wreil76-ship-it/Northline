import { NextResponse } from "next/server";
import { safeEqual } from "./crypto";

export const SESSION_COOKIE = "nl_session";
export const CSRF_COOKIE = "nl_csrf";

export function json(data: unknown, status = 200, headers?: HeadersInit): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: {
      "cache-control": "private, no-store",
      ...headers,
    },
  });
}

export function error(message: string, status: number): NextResponse {
  return json({ error: message }, status);
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function cookieSecure(): boolean {
  // Published hosts terminate TLS and set CURSOR_APP_ID. Local `next start` is plain HTTP.
  return (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
}

export function applySessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: 0,
  });
}

export function applyCsrfCookie(response: NextResponse, token: string): void {
  response.cookies.set(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
}

export function assertSameOrigin(request: Request): string | null {
  const site = request.headers.get("sec-fetch-site");
  if (site) {
    if (site === "same-origin" || site === "none") return null;
    return "Cross-site request blocked.";
  }
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") return "Missing request origin.";
  return null;
}

export function assertCsrf(request: Request): string | null {
  const originError = assertSameOrigin(request);
  if (originError) return originError;
  const cookie = readCookie(request, CSRF_COOKIE);
  const header = request.headers.get("x-csrf-token");
  if (!cookie || !header || !safeEqual(cookie, header)) return "Invalid CSRF token.";
  return null;
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}
