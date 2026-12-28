import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isAdminUser } from "./lib/admin";
import { GIPHY_MEDIA_CSP } from "./lib/giphy-id";
import { getSession } from "./lib/auth";
import { ownAgePolicy, restrictedPathAllowed } from "./lib/age-policy";
import { isIndexablePage, PUBLIC_CRAWLER_FILES } from "./lib/public-pages";
import { directPodcastOrigin } from "./lib/podcast-worker-client";

const SESSION_COOKIE = "nl_session";

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const path = request.nextUrl.pathname;
  if (request.cookies.get(SESSION_COOKIE)?.value) {
    const session = await getSession(request);
    if (session && !restrictedPathAllowed(request.method, path, ownAgePolicy(session.user).access)) {
      const restricted = path.startsWith("/api")
        ? NextResponse.json({ error: "Open joingiver.ca in your browser to confirm adult eligibility or manage your account." }, { status: 403, headers: { "Cache-Control": "private, no-store" } })
        : NextResponse.redirect(new URL("/", request.url));
      restricted.headers.set("X-Robots-Tag", "noindex, nofollow");
      return applySecurityHeaders(restricted, nonce);
    }
  }
  const adminPath = path === "/admin" || path.startsWith("/api/admin");
  if (adminPath) {
    const denied = await adminDeniedResponse(request, path);
    if (denied) {
      denied.headers.set("X-Robots-Tag", "noindex, nofollow");
      return applySecurityHeaders(denied, nonce);
    }
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  const publicFile = PUBLIC_CRAWLER_FILES.some((file) => file === path);
  const publicPage = isIndexablePage(path) && !request.nextUrl.search;
  if (!publicFile && !publicPage) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  const directMediaOrigin=/^\/podcasts\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(path)?directPodcastOrigin():null;
  const secured = applySecurityHeaders(response, nonce, directMediaOrigin);
  if(directMediaOrigin)secured.headers.set("Referrer-Policy","no-referrer");
  if (path === "/reset-password") {
    secured.headers.set("Referrer-Policy", "no-referrer");
    secured.headers.set("Cache-Control", "private, no-store");
  }
  return secured;
}

async function adminDeniedResponse(request: NextRequest, path: string) {
  const api = path.startsWith("/api/");
  if (!request.cookies.get(SESSION_COOKIE)?.value) {
    return deny(api, "Sign in to continue.", 401);
  }
  const session = await getSession(request);
  if (!session) return deny(api, "Sign in to continue.", 401);
  if (!(await isAdminUser(session.user))) return deny(api, "Admin access required.", 403);
  return null;
}

function deny(api: boolean, message: string, status: number) {
  if (api) {
    return NextResponse.json(
      { error: message },
      { status, headers: { "cache-control": "private, no-store" } },
    );
  }
  const title = status === 401 ? "Sign in required" : "Admin access required";
  const detail =
    status === 401
      ? "Sign in with an admin account to open this page."
      : "This page is only available to the site admin.";
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #101318; color: #e7ebf1; font-family: "IBM Plex Sans", "Segoe UI", sans-serif; }
    main { max-width: 28rem; padding: 24px; }
    h1 { font-family: Fraunces, Georgia, serif; font-weight: 600; }
    p { color: #9aa6b6; line-height: 1.5; }
    a { color: #c4454f; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${detail}</p>
    <p><a href="/">Back to Giv'er</a></p>
  </main>
</body>
</html>`;
  return new NextResponse(html, {
    status,
    headers: { "cache-control": "private, no-store", "content-type": "text/html; charset=utf-8" },
  });
}

function applySecurityHeaders(response: NextResponse, nonce: string, directMediaOrigin:string|null=null) {
  const dev = process.env.NODE_ENV !== "production";
  const giphy = Boolean(process.env.GIPHY_WEB_KEY?.trim());
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data:${giphy ? " " + GIPHY_MEDIA_CSP : ""}`,
    `media-src 'self' blob:${giphy ? " " + GIPHY_MEDIA_CSP : ""}${directMediaOrigin?" "+directMediaOrigin:""}`,
    "font-src 'self'",
    `connect-src 'self'${giphy ? " https://api.giphy.com" : ""}${directMediaOrigin?" "+directMediaOrigin:""}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Meta’s official post/video player redirects to its mobile video plugin on Safari.
    // Allow the specific plugin, not the entire mobile site or any Meta scripts.
    "frame-src 'self' https://www.facebook.com/plugins/video.php https://www.facebook.com/plugins/post.php https://m.facebook.com/plugins/video.php https://www.instagram.com/p/ https://www.instagram.com/reel/ https://www.tiktok.com/player/v1/ https://embed.music.apple.com/",
    "frame-ancestors 'none'",
  ].join("; ");

  response.headers.set("Content-Security-Policy", csp);
  // Browsers receiving this on HTTPS should not fall back to HTTP.
  if (!dev) response.headers.set("Strict-Transport-Security", "max-age=31536000");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  response.headers.set("X-DNS-Prefetch-Control", "off");
  return response;
}

export const config = {
  // The raw video route enforces its own upload bounds instead of buffering in Proxy.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|api/videos$|api/podcasts/upload/).*)"],
};
