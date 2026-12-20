import { randomBytes } from "node:crypto";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const MODE = process.env.VERIFY_GIPHY_MODE ?? "configured";
const PASSWORD = process.env.VERIFY_PASSWORD || `${randomBytes(9).toString("base64url")}A1`;
const API_KEY = process.env.GIPHY_API_KEY || "giver-test-giphy-key";
const MOCK = (process.env.GIPHY_API_BASE ?? "http://127.0.0.1:3456").replace(/\/$/, "");

function jar() {
  const cookies = new Map();
  return {
    store(response) {
      const raw = response.headers.getSetCookie?.() ?? [];
      for (const entry of raw) {
        const [pair] = entry.split(";");
        const eq = pair.indexOf("=");
        if (eq > 0) cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    },
    header() {
      return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    csrf() {
      return decodeURIComponent(cookies.get("nl_csrf") ?? "");
    },
  };
}

async function request(session, path, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("origin", BASE);
  headers.set("sec-fetch-site", "same-origin");
  if (session?.header()) headers.set("cookie", session.header());
  const method = (init.method ?? "GET").toUpperCase();
  if (session && method !== "GET" && method !== "HEAD") headers.set("x-csrf-token", session.csrf());
  const response = await fetch(BASE + path, { ...init, headers });
  session?.store(response);
  const buffer = Buffer.from(await response.arrayBuffer());
  const text = buffer.toString("utf8");
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data, text, buffer, headers: response.headers };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function signup(handle) {
  const session = jar();
  const me = await request(session, "/api/me");
  if (me.status !== 200) throw new Error("Could not start a session");
  const result = await request(session, "/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      handle,
      displayName: handle,
      email: `${handle}@giver.test`,
      password: PASSWORD,
      location: "Lisbon",
    }),
  });
  if (result.status !== 200) throw new Error(`signup ${handle} failed: ${JSON.stringify(result.data)}`);
  await request(session, "/api/me");
  return session;
}

async function checkCsp() {
  const home = await fetch(BASE + "/");
  const csp = home.headers.get("content-security-policy") ?? "";
  assert(csp.includes("img-src 'self'"), `CSP img-src is not locked to self: ${csp}`);
  assert(!csp.includes("giphy.com"), "CSP should not allow GIPHY image hosts");
}

async function unconfigured() {
  await checkCsp();
  const health = await request(null, "/api/health");
  assert(health.status === 200 && health.data?.ok === true, "health check failed without GIPHY_API_KEY");
  const anon = await request(null, "/api/giphy/trending");
  assert(anon.status === 401, "trending should require sign-in");
  const stamp = Date.now().toString(36);
  const session = await signup(`gifoff${stamp}`.slice(0, 20));
  const trending = await request(session, "/api/giphy/trending");
  assert(trending.status === 200, `unconfigured trending status ${trending.status}`);
  assert(trending.data?.configured === false, "unconfigured trending should report configured false");
  assert(Array.isArray(trending.data?.gifs) && trending.data.gifs.length === 0, "unconfigured trending should return no GIFs");
  assert(String(trending.data?.message ?? "").includes("GIPHY_API_KEY"), "unconfigured message should mention GIPHY_API_KEY");
  const search = await request(session, "/api/giphy/search?q=cats");
  assert(search.status === 200 && search.data?.configured === false, "unconfigured search should stay graceful");
  const attach = await request(session, "/api/giphy/attach", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "trendgif1" }),
  });
  assert(attach.status === 503, "attach should refuse when GIPHY is unconfigured");
  console.log("verify-giphy: unconfigured checks passed");
}

async function configured() {
  await checkCsp();
  const stamp = Date.now().toString(36);
  const handle = `gifon${stamp}`.slice(0, 20);
  const session = await signup(handle);

  const trending = await request(session, "/api/giphy/trending");
  assert(trending.status === 200, `trending failed: ${JSON.stringify(trending.data)}`);
  assert(trending.data?.configured === true, "trending should be configured");
  assert(trending.data.gifs.some((gif) => gif.id === "trendgif1"), "trending missing mock GIF");
  assert(!trending.data.gifs.some((gif) => gif.id === "badhost1"), "trending should drop GIFs with non-GIPHY media hosts");
  assert(!JSON.stringify(trending.data).includes(API_KEY), "trending response leaked the API key");
  assert(
    trending.data.gifs.every((gif) => String(gif.previewUrl).startsWith("/api/giphy/preview/")),
    "preview URLs must stay on Giv'er",
  );

  const search = await request(session, "/api/giphy/search?q=cats%00%1f");
  assert(search.status === 200, `search failed: ${JSON.stringify(search.data)}`);
  assert(search.data.gifs.some((gif) => gif.id === "searchgif1"), "search missing mock GIF");
  assert(search.data.query === "cats", `search query was not sanitized: ${search.data.query}`);

  const preview = await request(session, "/api/giphy/preview/trendgif1");
  assert(preview.status === 200, `preview failed: ${preview.status}`);
  assert((preview.headers.get("content-type") ?? "").startsWith("image/"), "preview is not an image");
  assert(preview.buffer.length > 0, "preview body empty");

  const allowed = `${MOCK}/media/trendgif1.gif`;
  const proxied = await request(session, `/api/giphy/media?url=${encodeURIComponent(allowed)}`);
  assert(proxied.status === 200, `allowlisted media proxy failed: ${proxied.status}`);

  const blocked = [
    "https://evil.example/x.gif",
    "https://media.giphy.com.evil.test/x.gif",
    "http://169.254.169.254/latest/meta-data",
    "https://127.0.0.1/secret.gif",
  ];
  for (const url of blocked) {
    const result = await request(session, `/api/giphy/media?url=${encodeURIComponent(url)}`);
    assert(result.status === 400, `non-allowlisted URL should be 400: ${url} (${result.status})`);
  }
  const redirected = await request(session, `/api/giphy/media?url=${encodeURIComponent(`${MOCK}/ssrf-redirect`)}`);
  assert(redirected.status !== 200, "redirect to a private address was followed");

  const attached = await request(session, "/api/giphy/attach", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "trendgif1" }),
  });
  assert(attached.status === 201 && attached.data?.id, `attach failed: ${JSON.stringify(attached.data)}`);
  const mediaId = attached.data.id;

  const posted = await request(session, "/api/posts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body: "GIF post", mediaId }),
  });
  assert(posted.status === 201 && posted.data?.post?.mediaId === mediaId, `GIF post failed: ${JSON.stringify(posted.data)}`);
  const postId = posted.data.post.id;

  const replyAttach = await request(session, "/api/giphy/attach", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "searchgif1" }),
  });
  assert(replyAttach.status === 201 && replyAttach.data?.id, `reply attach failed: ${JSON.stringify(replyAttach.data)}`);
  const replied = await request(session, "/api/posts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body: "GIF reply", replyToId: postId, mediaId: replyAttach.data.id }),
  });
  assert(replied.status === 201 && replied.data?.post?.mediaId === replyAttach.data.id, `GIF reply failed: ${JSON.stringify(replied.data)}`);

  const quoted = await request(session, "/api/posts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body: "GIF quote", quoteOfId: postId }),
  });
  assert(quoted.status === 201 && quoted.data?.post?.quote?.mediaId === mediaId, `quoted GIF missing: ${JSON.stringify(quoted.data)}`);

  const feed = await request(session, "/api/feed?tab=latest");
  const feedPost = (feed.data?.posts ?? []).find((post) => post.id === postId);
  assert(feedPost?.mediaId === mediaId, "feed did not include the GIF post");
  const media = await request(session, `/api/media/${mediaId}`);
  assert(media.status === 200, "saved GIF media was not served");
  assert((media.headers.get("content-type") ?? "").includes("image/"), "saved GIF media is not an image");

  const thread = await request(session, `/api/posts/${postId}`);
  assert((thread.data?.replies ?? []).some((reply) => reply.mediaId === replyAttach.data.id), "thread missing GIF reply");

  const profilePage = await request(session, `/api/users/${handle}`);
  assert((profilePage.data?.posts ?? []).some((post) => post.mediaId === mediaId), "profile missing GIF post");

  console.log("verify-giphy: configured checks passed");
}

if (MODE === "unconfigured") {
  await unconfigured();
} else {
  await configured();
}
