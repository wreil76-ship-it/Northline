// Run against an isolated local build: npm run build && node scripts/test-post-video.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

const temp = await mkdtemp(join(tmpdir(), "giver-video-test-"));
const socket = createServer();
await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const env = { ...process.env, DATA_DIR: join(temp, "data"), NEXT_TELEMETRY_DISABLED: "1" };
for (const key of ["DATABASE_URL", "CURSOR_APP_ID", "FLY_APP_NAME", "TRUST_PROXY"]) delete env[key];
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)],
  { env, stdio: ["ignore", "ignore", "inherit"] });
const input = join(temp, "source.mov");
const webm = join(temp, "source.webm");
const thirtyFile = join(temp, "thirty.mp4");
const minuteFile = join(temp, "minute.mp4");
const largeSegment = join(temp, "large-segment.mov");
const oversizedResolutionFile = join(temp, "resolution.mp4");
const longFile = join(temp, "long.mp4");
const segmentFile = join(temp, "segment.mp4");
const extendedFile = join(temp, "extended.mp4");
const maxFile = join(temp, "max.mp4");
const resultFile = join(temp, "output.mp4");
const marker = "SYNTHETIC_PRIVATE_METADATA_41";
const ff = (...args) => execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args]);

function client() {
  const cookies = new Map();
  return async (path, { method = "GET", body, headers = {} } = {}) => {
    const h = new Headers(headers);
    h.set("cookie", [...cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    if (method !== "GET" && method !== "HEAD") {
      h.set("origin", origin);
      if (!h.has("x-csrf-token")) h.set("x-csrf-token", cookies.get("nl_csrf") ?? "");
    }
    if (body && typeof body === "string") h.set("content-type", "application/json");
    const response = await fetch(origin + path, { method, body, headers: h });
    for (const cookie of response.headers.getSetCookie()) {
      const [kv] = cookie.split(";");
      const i = kv.indexOf("=");
      cookies.set(kv.slice(0, i), kv.slice(i + 1));
    }
    return response;
  };
}
const sendJson = (api, path, body, method = "POST") => api(path, { method, body: JSON.stringify(body) });
async function signup(handle) {
  const api = client();
  await api("/api/me");
  const response = await sendJson(api, "/api/auth/signup",
    { email: `${handle}@example.test`, handle, displayName: handle, password: "not-a-real-password1" });
  assert.equal(response.status, 200, await response.text());
  return api;
}

try {
  const start = Date.now();
  while (true) {
    try { if ((await fetch(origin + "/api/health")).ok) break; } catch {}
    assert.ok(Date.now() - start < 15000, "App failed to start");
    await delay(120);
  }
  ff("-f", "lavfi", "-i", "testsrc2=size=176x320:rate=15", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
    "-t", "1", "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p", "-c:a", "aac",
    "-metadata", `comment=${marker}`, input);
  ff("-f", "lavfi", "-i", "color=size=100x70:rate=5", "-t", "1", "-c:v", "libvpx", "-threads", "1", webm);
  ff("-f", "lavfi", "-i", "color=size=100x70:rate=2", "-t", "30", "-c:v", "libx264", "-threads", "1", thirtyFile);
  // A high-bitrate minute from a phone can easily exceed 40 MiB. A short
  // moving 1080p segment with constant-rate filler exercises large real
  // media input without relying on private footage or a giant test encode.
  ff("-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
    "-t", "6", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "1", "-b:v", "19M", "-minrate", "19M", "-maxrate", "19M", "-bufsize", "19M",
    "-x264-params", "nal-hrd=cbr:force-cfr=1", "-pix_fmt", "yuv420p", "-c:a", "aac", "-metadata", `comment=${marker}`, largeSegment);
  ff("-stream_loop", "10", "-i", largeSegment, "-t", "60", "-c", "copy", "-metadata", `comment=${marker}`, minuteFile);
  ff("-f", "lavfi", "-i", "color=size=1922x1080:rate=2", "-t", "1", "-c:v", "libx264", "-threads", "1", oversizedResolutionFile);
  ff("-f", "lavfi", "-i", "color=size=100x70:rate=2", "-t", "181", "-c:v", "libx264", "-threads", "1", longFile);
  // High-resolution moving synthetic video with silent audio and embedded synthetic metadata;
  // loop a short segment to exercise the entire 150/180-second conversion.
  ff("-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
    "-t", "15", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "1", "-b:v", "1500k", "-maxrate", "1500k", "-bufsize", "1500k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-metadata", `comment=${marker}`, segmentFile);
  ff("-stream_loop", "11", "-i", segmentFile, "-t", "150", "-c", "copy", "-metadata", `comment=${marker}`, extendedFile);
  ff("-stream_loop", "12", "-i", segmentFile, "-t", "180", "-c", "copy", "-metadata", `comment=${marker}`, maxFile);
  const bytes = await readFile(input);
  const unauthenticated = client();
  const alice = await signup("alice");
  const bob = await signup("bob");

  const upload = (api, body = bytes, headers = {}) => api("/api/videos", { method: "POST", body, headers });
  assert.ok([401, 403].includes((await upload(unauthenticated)).status));
  assert.equal((await upload(alice, bytes, { "x-csrf-token": "wrong" })).status, 403);
  assert.equal((await upload(alice, Buffer.alloc(150 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await upload(alice, Buffer.from("ordinary text, not a clip"))).status, 400);
  const tooLong = await upload(alice, await readFile(longFile));
  assert.equal(tooLong.status, 400);
  assert.match(await tooLong.text(), /180 seconds/);
  const resolution = await upload(alice, await readFile(oversizedResolutionFile));
  assert.equal(resolution.status, 400);
  assert.match(await resolution.text(), /1080p/);
  const thirty = await upload(alice, await readFile(thirtyFile));
  assert.equal(thirty.status, 201, await thirty.text());
  const largeMinute = await readFile(minuteFile);
  assert.ok(largeMinute.length > 120 * 1024 * 1024 && largeMinute.length <= 150 * 1024 * 1024, `large one-minute source must be >120 and <=150 MiB: ${largeMinute.length}`);
  const minuteStart = performance.now();
  const minute = await upload(alice, largeMinute);
  assert.equal(minute.status, 201, await minute.clone().text());
  const minuteId = (await minute.json()).id;
  const minutePost = await sendJson(alice, "/api/posts", { body: "Minute clip", mediaId: minuteId });
  assert.equal(minutePost.status, 201);
  const minuteStored = Buffer.from(await (await bob(`/api/media/${minuteId}`)).arrayBuffer());
  assert.ok(minuteStored.length > 100 && minuteStored.length <= 8 * 1024 * 1024);
  await writeFile(resultFile, minuteStored);
  const minuteProbe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_format", "-of", "json", resultFile]));
  assert.ok(Number(minuteProbe.format.duration) >= 59.4 && Number(minuteProbe.format.duration) <= 60.1, "minute clip was not fully preserved");
  assert.ok(!minuteStored.includes(marker));
  console.log(`High-bitrate 60s: ${largeMinute.length} input bytes, ${minuteStored.length} stored bytes, ${Math.round(performance.now()-minuteStart)}ms end-to-end local`);
  for (const [file, seconds] of [[extendedFile, 150], [maxFile, 180]]) {
    const source = await readFile(file);
    assert.ok(source.length > 20 * 1024 * 1024 && source.length <= 40 * 1024 * 1024, "extended input must exercise the raised input size");
    const began = performance.now();
    const uploaded = await upload(alice, source);
    assert.equal(uploaded.status, 201, await uploaded.clone().text());
    const { id: extendedId } = await uploaded.json();
    assert.equal((await sendJson(alice, "/api/posts", { body: "Extended synthetic clip", mediaId: extendedId })).status, 201);
    const stored = Buffer.from(await (await bob(`/api/media/${extendedId}`)).arrayBuffer());
    assert.ok(stored.length > 100 && stored.length <= 8 * 1024 * 1024);
    assert.ok(!stored.includes(marker));
    await writeFile(resultFile, stored);
    const extendedProbe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", resultFile]));
    assert.ok(Number(extendedProbe.format.duration) >= seconds - 0.6 && Number(extendedProbe.format.duration) <= seconds + 0.1);
    assert.equal(extendedProbe.streams[0].codec_name, "h264");
    assert.ok(extendedProbe.streams[0].height <= 480 && extendedProbe.streams[0].width <= 854);
    assert.equal(extendedProbe.streams[1].codec_name, "aac");
    assert.equal((await bob(`/api/media/${extendedId}`, { headers: { range: "bytes=0-1" } })).status, 206);
    console.log(`Extended ${seconds}s: ${source.length} input bytes, ${stored.length} stored bytes, ${Math.round(performance.now()-began)}ms end-to-end local`);
  }
  const convertedWebm = await upload(alice, await readFile(webm));
  assert.equal(convertedWebm.status, 201, await convertedWebm.text());
  const video = await upload(alice);
  assert.equal(video.status, 201);
  const { id } = await video.json();
  const mediaPath = `/api/media/${id}`;
  assert.equal((await unauthenticated(mediaPath)).status, 401);
  assert.equal((await bob(mediaPath, { headers: { range: "bytes=0-1" } })).status, 404);

  const postedResponse = await sendJson(alice, "/api/posts", { body: "Sample clip", mediaId: id });
  assert.equal(postedResponse.status, 201);
  const { post } = await postedResponse.json();
  assert.equal(post.mediaKind, "video");
  const range = await bob(mediaPath, { headers: { range: "bytes=0-1" } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("content-type"), "video/mp4");
  assert.match(range.headers.get("cache-control"), /private, no-store/);
  assert.equal(range.headers.get("content-length"), "2");
  assert.match(range.headers.get("content-range"), /^bytes 0-1\/\d+$/);
  assert.equal((await range.arrayBuffer()).byteLength, 2);
  const head = await bob(mediaPath, { method: "HEAD" });
  const size = Number(head.headers.get("content-length"));
  assert.ok(size > 100);
  assert.equal((await bob(mediaPath, { headers: { range: "bytes=-7" } })).headers.get("content-length"), "7");
  assert.equal((await bob(mediaPath, { headers: { range: `bytes=${size}-` } })).status, 416);
  const stored = Buffer.from(await (await bob(mediaPath)).arrayBuffer());
  assert.equal(stored.length, size);
  await writeFile(resultFile, stored);
  assert.ok(!stored.includes(marker));
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", resultFile]));
  assert.equal(probe.streams[0].codec_name, "h264");
  assert.equal(probe.streams[0].height, 320);
  assert.equal(probe.streams[1].codec_name, "aac");

  const quote = await (await sendJson(bob, "/api/posts", { quoteOfId: post.id, body: "Sample quote" })).json();
  assert.equal(quote.post.quote.mediaKind, "video");
  assert.equal((await sendJson(alice, "/api/me", { visibility: "approved" }, "PATCH")).status, 200);
  assert.equal((await bob(mediaPath)).status, 404);
  assert.equal((await sendJson(alice, "/api/me", { visibility: "public" }, "PATCH")).status, 200);
  assert.equal((await sendJson(alice, "/api/users/bob/relate", { action: "block" })).status, 200);
  assert.equal((await bob(mediaPath)).status, 404);

  const jpg = join(temp, "sample.jpg");
  ff("-f", "lavfi", "-i", "color=size=24x24", "-frames:v", "1", "-threads", "1", jpg);
  const data = new FormData();
  data.set("file", new Blob([await readFile(jpg)], { type: "image/jpeg" }), "photo.jpg");
  const photo = await alice("/api/media", { method: "POST", body: data });
  assert.equal(photo.status, 201);
  const imageId = (await photo.json()).id;
  const image = await (await sendJson(alice, "/api/posts", { body: "", mediaId: imageId })).json();
  assert.equal(image.post.mediaKind, "image");
  assert.equal((await alice(`/api/media/${imageId}`)).headers.get("content-type"), "image/webp");

  console.log("Passed 30, 60, 150 and 180 second uploads, 181 second and 1080p/150 MB rejection, stored 8 MiB cap, MOV/WebM encoding, metadata stripping, silent audio stream, playback ranges, private access and photo regression.");
} finally {
  child.kill();
  if (child.exitCode === null && child.signalCode === null) await new Promise((resolve) => child.once("exit", resolve));
  await rm(temp, { recursive: true, force: true });
}
