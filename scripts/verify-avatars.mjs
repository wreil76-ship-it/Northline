import { randomBytes } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const PASSWORD = process.env.VERIFY_PASSWORD || `${randomBytes(9).toString("base64url")}A1`;
const DATA_DIR = process.env.DATA_DIR?.trim() || "";
const UPLOADS = DATA_DIR ? path.join(DATA_DIR, "uploads") : path.join(".data", "uploads");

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

async function request(session, pathName, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("origin", BASE);
  headers.set("sec-fetch-site", "same-origin");
  if (session?.header()) headers.set("cookie", session.header());
  const method = (init.method ?? "GET").toUpperCase();
  if (session && method !== "GET" && method !== "HEAD") headers.set("x-csrf-token", session.csrf());
  const response = await fetch(BASE + pathName, { ...init, headers });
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

async function ready(session) {
  const me = await request(session, "/api/me");
  if (me.status !== 200) throw new Error("Could not start a session");
}

async function signup(handle) {
  const session = jar();
  await ready(session);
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
  await ready(session);
  return session;
}

async function fileExists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function jpegWithExif(color) {
  return sharp({
    create: { width: 64, height: 40, channels: 3, background: color },
  })
    .jpeg()
    .withExif({
      IFD0: { Copyright: "secret-gps-owner", ImageDescription: "do-not-keep" },
    })
    .toBuffer();
}

const stamp = Date.now().toString(36);
const alice = `ava${stamp}`.slice(0, 20);
const bob = `avb${stamp}`.slice(0, 20);

const home = await request(null, "/");
const csp = home.headers.get("content-security-policy") ?? "";
assert(csp.includes("img-src 'self' blob: data:"), `CSP img-src changed: ${csp}`);

const aliceSession = await signup(alice);
const bobSession = await signup(bob);

const first = await jpegWithExif({ r: 180, g: 40, b: 50 });
const firstMeta = await sharp(first).metadata();
assert(Boolean(firstMeta.exif), "fixture JPEG should include EXIF before upload");

const firstForm = new FormData();
firstForm.set("file", new Blob([first], { type: "image/jpeg" }), "avatar.jpg");
const uploaded = await request(aliceSession, "/api/me/avatar", { method: "POST", body: firstForm });
assert(uploaded.status === 201, `avatar upload failed: ${uploaded.status} ${JSON.stringify(uploaded.data)}`);
assert(uploaded.data.metadataStripped === true, "upload should report metadata stripped");
assert(typeof uploaded.data.avatarId === "string", "upload should return avatar id");
assert(uploaded.data.avatarUrl === `/api/avatars/${alice}?v=${uploaded.data.avatarId}`, "upload should return avatar url");

const firstId = uploaded.data.avatarId;
const firstPath = path.join(UPLOADS, `${firstId}.webp`);
assert(await fileExists(firstPath), `avatar file missing at ${firstPath}`);

const me = await request(aliceSession, "/api/me");
assert(me.data.user.avatarId === firstId, "session user should include avatar id");
assert(me.data.user.avatarUrl === uploaded.data.avatarUrl, "session user should include avatar url");

const profile = await request(bobSession, `/api/users/${alice}`);
assert(profile.data.profile.avatarUrl === uploaded.data.avatarUrl, "profile should expose avatar url");

const post = await request(aliceSession, "/api/posts", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ body: `Avatar check ${stamp}` }),
});
assert(post.status === 201, `post failed: ${JSON.stringify(post.data)}`);
assert(post.data.post.author.avatarUrl === uploaded.data.avatarUrl, "feed post should include author avatar");

const feed = await request(bobSession, "/api/feed?tab=latest");
const feedPost = (feed.data.posts ?? []).find((item) => item.id === post.data.post.id);
assert(feedPost?.author?.avatarUrl === uploaded.data.avatarUrl, "home feed should include author avatar");

const served = await request(bobSession, uploaded.data.avatarUrl);
assert(served.status === 200, `avatar GET failed: ${served.status}`);
assert((served.headers.get("content-type") ?? "").includes("image/webp"), "avatar should be served as webp");
const servedMeta = await sharp(served.buffer).metadata();
assert(servedMeta.format === "webp", "stored avatar should be webp");
assert(!servedMeta.exif, "stored avatar should not keep EXIF metadata");
assert(servedMeta.width === 512 && servedMeta.height === 512, "avatar should be cropped to 512 square");

const quote = await request(bobSession, "/api/posts", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ body: `quoting ${stamp}`, quoteOfId: post.data.post.id }),
});
assert(quote.status === 201, `quote failed: ${JSON.stringify(quote.data)}`);
assert(quote.data.post.quote?.authorAvatarUrl === uploaded.data.avatarUrl, "quote should include author avatar");

const reply = await request(bobSession, "/api/posts", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ body: `reply ${stamp}`, replyToId: post.data.post.id }),
});
assert(reply.status === 201, `reply failed: ${JSON.stringify(reply.data)}`);

const search = await request(bobSession, `/api/search?q=${encodeURIComponent(alice)}`);
assert(
  (search.data.people ?? []).some((person) => person.handle === alice && person.avatarUrl === uploaded.data.avatarUrl),
  "search should include avatar url",
);

const second = await jpegWithExif({ r: 30, g: 90, b: 160 });
const secondForm = new FormData();
secondForm.set("file", new Blob([second], { type: "image/jpeg" }), "avatar-2.jpg");
const replaced = await request(aliceSession, "/api/me/avatar", { method: "POST", body: secondForm });
assert(replaced.status === 201, `avatar replace failed: ${replaced.status} ${JSON.stringify(replaced.data)}`);
assert(replaced.data.avatarId !== firstId, "replace should store a new avatar id");
assert(!(await fileExists(firstPath)), "old avatar file should be removed after replace");
const secondPath = path.join(UPLOADS, `${replaced.data.avatarId}.webp`);
assert(await fileExists(secondPath), "replacement avatar file should exist");

const oldGone = await request(bobSession, `/api/avatars/${alice}?v=${firstId}`);
assert(oldGone.status === 200, "avatar route should serve the current photo even with an old cache key");
const current = await request(bobSession, replaced.data.avatarUrl);
assert(current.status === 200, "replacement avatar should be readable");

const invalidForm = new FormData();
invalidForm.set("file", new Blob([Buffer.from("not-an-image")], { type: "text/plain" }), "notes.txt");
const invalid = await request(aliceSession, "/api/me/avatar", { method: "POST", body: invalidForm });
assert(invalid.status === 400, `invalid file should 400, got ${invalid.status}`);

const fakePng = new FormData();
fakePng.set("file", new Blob([Buffer.from("still-not-an-image")], { type: "image/png" }), "fake.png");
const fake = await request(aliceSession, "/api/me/avatar", { method: "POST", body: fakePng });
assert(fake.status === 400, `mismatched image bytes should 400, got ${fake.status}`);

const oversized = Buffer.alloc(4 * 1024 * 1024 + 80 * 1024, 1);
const oversizedUpload = await request(aliceSession, "/api/me/avatar", {
  method: "POST",
  headers: { "content-type": "multipart/form-data; boundary=giver" },
  body: oversized,
});
assert(oversizedUpload.status === 413, `oversized avatar should 413, got ${oversizedUpload.status}`);

const removed = await request(aliceSession, "/api/me/avatar", { method: "DELETE" });
assert(removed.status === 200, `avatar remove failed: ${removed.status}`);
assert(!(await fileExists(secondPath)), "avatar file should be removed after delete");

const after = await request(aliceSession, "/api/me");
assert(after.data.user.avatarId == null, "removed avatar id should be empty");
assert(after.data.user.avatarUrl == null, "removed avatar url should be empty");

const missing = await request(bobSession, `/api/avatars/${alice}`);
assert(missing.status === 404, `removed avatar should 404, got ${missing.status}`);

const profileAfter = await request(bobSession, `/api/users/${alice}`);
assert(profileAfter.data.profile.avatarUrl == null, "profile should fall back after remove");

console.log("verify-avatars: upload, strip, replace, remove, and reject checks passed");
