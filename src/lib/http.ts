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
    if (rawKey === name) {
      try { return decodeURIComponent(rest.join("=")); }
      catch { return null; }
    }
  }
  return null;
}

export function cookieSecure(request?: Request): boolean {
  if ((process.env.CURSOR_APP_ID?.trim() ?? "") !== "") return true;
  if ((process.env.FLY_APP_NAME?.trim() ?? "") !== "") return true;
  const proto = request?.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  return proto === "https";
}

export function applySessionCookie(response: NextResponse, token: string, request?: Request): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(request),
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
}

export function clearSessionCookie(response: NextResponse, request?: Request): void {
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(request),
    path: "/",
    maxAge: 0,
  });
}

export function applyCsrfCookie(response: NextResponse, token: string, request?: Request): void {
  response.cookies.set(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: "lax",
    secure: cookieSecure(request),
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  });
}

export function assertSameOrigin(request: Request): string | null {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return "Cross-site request blocked.";

  // Fetch Metadata is an additional browser signal, not a substitute for
  // checking Origin. Native clients and older browsers may omit it.
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") return "Missing request origin.";
  try {
    const incoming = new URL(request.url);
    const host = request.headers.get("host") ?? incoming.host;
    if (/[\s@/?#\\]/.test(host)) return "Invalid request host.";
    // Fly terminates TLS in front of Next. Don't compare a public HTTPS Origin
    // with the internal HTTP transport, or trust an arbitrary forwarded host.
    const scheme = cookieSecure(request) ? "https:" : incoming.protocol;
    const expected = new URL(`${scheme}//${host}`).origin;
    if (origin !== expected) return "Cross-site request blocked.";
  } catch {
    return "Invalid request origin.";
  }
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
