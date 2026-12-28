// Run against an isolated, local production build only: npm run build && node scripts/test-direct-messages.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const data = await mkdtemp(join(tmpdir(), "giver-dm-test-"));
const read = [];
const translator = createServer(async (request, response) => {
  assert.equal(request.url, "/translate");
  let payload = "";
  for await (const chunk of request) payload += chunk;
  read.push(JSON.parse(payload));
  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ translatedText: "Hello from Canada" }));
});
await new Promise((resolve) => translator.listen(0, "127.0.0.1", resolve));
const port = translator.address().port;
const socket = createServer();
await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
const siteport = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const origin = `http://127.0.0.1:${siteport}`;
const env = { ...process.env, DATA_DIR: data, ADMIN_HANDLES: "owner", ALLOW_LOCAL_DM_TRANSLATION: "1",
  DM_TRANSLATION_URL: `http://127.0.0.1:${port}/translate`, NEXT_TELEMETRY_DISABLED: "1" };
for (const key of ["DATABASE_URL", "CURSOR_APP_ID", "FLY_APP_NAME", "TRUST_PROXY"]) delete env[key];
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(siteport)],
  { env, stdio: ["ignore", "ignore", "inherit"] });

async function request(path, { jar = new Map(), method = "GET", body, csrf = true } = {}) {
  const headers = { cookie: [...jar].map(([key, value]) => `${key}=${value}`).join("; ") };
  if (method !== "GET") {
    headers.origin = origin;
    headers["content-type"] = "application/json";
    if (csrf) headers["x-csrf-token"] = jar.get("nl_csrf") ?? "";
  }
  const response = await fetch(origin + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  for (const line of response.headers.getSetCookie()) {
    const first = line.split(";")[0];
    const index = first.indexOf("=");
    jar.set(first.slice(0, index), first.slice(index + 1));
  }
  return { status: response.status, cache: response.headers.get("cache-control"), data: await response.json() };
}
async function as(handle) {
  const jar = new Map();
  await request("/api/me", { jar });
  const out = await request("/api/auth/signup", { jar, method: "POST", body: {
    email: `${handle}@example.test`, handle, password: "test-app-password1", displayName: handle.toUpperCase(),
  } });
  assert.equal(out.status, 200, JSON.stringify(out));
  return (path, method = "GET", body, csrf) => request(path, { jar, method, body, csrf });
}
const configure = (api, dmPolicy) => api("/api/me", "PATCH", { dmPolicy });
const send = (api, who, body = "Unsent probe") => api(`/api/messages/${who}`, "POST", { body });

try {
  const started = Date.now();
  while (true) {
    try { if ((await request("/api/health")).status === 200) break; } catch {}
    assert.ok(Date.now() - started < 15000, "App did not start");
    await delay(150);
  }
  const alice = await as("alice");
  const bob = await as("bob");
  const other = await as("other");
  const mod = await as("tester");
  const owner = await as("owner");
  assert.equal((await owner("/api/admin/moderator", "POST", { handle: "tester", role: "moderator" })).status, 200);

  assert.equal((await request("/api/messages")).status, 401);
  assert.equal((await request("/api/dm-unread")).status, 401);
  const unread = async (who) => {
    const result = await who("/api/dm-unread");
    assert.equal(result.status, 200);
    assert.match(result.cache, /private, no-store/);
    return result.data.unreadConversations;
  };
  const opened = (who, handle, through, csrf = true) => who(`/api/messages/${handle}`, "PATCH", { through }, csrf);
  assert.equal(await unread(bob), 0);
  assert.equal((await alice("/api/me")).data.user.dmPolicy, "following");
  assert.equal((await send(alice, "bob")).status, 403);
  assert.equal((await bob("/api/users/alice/relate", "POST", { action: "follow" })).status, 200);
  assert.equal((await alice("/api/messages/bob", "POST", { body: "CSRF probe" }, false)).status, 403);
  assert.equal((await send(alice, "bob", "a".repeat(2001))).status, 400);
  const sent = await send(alice, "bob", "Bonjour du Canada");
  assert.equal(sent.status, 201, JSON.stringify(sent));
  const { id } = sent.data.message;
  assert.equal(read.length, 0, "Translation must never run automatically");
  const inbox = await bob("/api/messages");
  assert.equal(inbox.data.conversations[0].handle, "alice");
  assert.equal(inbox.data.serverTranslation, true);
  assert.match(inbox.cache, /private, no-store/);
  assert.equal((await bob("/api/messages/alice")).data.messages[0].body, "Bonjour du Canada");
  assert.equal((await other("/api/messages/alice")).data.messages.length, 0);
  assert.equal((await mod("/api/messages/bob")).data.messages.length, 0);

  assert.equal(inbox.data.conversations[0].unread, true);
  assert.equal(await unread(bob), 1);
  assert.equal(await unread(alice), 0);
  assert.equal((await alice("/api/messages/bob")).data.messages[0].unread, false);
  assert.equal((await bob("/api/messages/alice")).data.messages[0].unread, true);
  assert.equal(await unread(other), 0);
  assert.equal((await opened(bob, "alice", id, false)).status, 403);
  await opened(other, "alice", id);
  await opened(alice, "bob", id);
  assert.equal(await unread(bob), 1);
  const newer = await send(alice, "bob", "A second unread message");
  assert.equal(newer.status, 201);
  assert.equal(await unread(bob), 1, "Count conversations, not individual messages");
  assert.equal((await opened(bob, "alice", id)).status, 200);
  assert.equal(await unread(bob), 1, "Opening an earlier message must not clear a newer one");
  assert.equal((await opened(bob, "alice", newer.data.message.id)).status, 200);
  assert.equal(await unread(bob), 0);
  assert.equal((await bob("/api/messages")).data.conversations[0].unread, false);
  assert.equal((await send(alice, "bob", "Badge should hide after a block")).status, 201);
  assert.equal(await unread(bob), 1);

  assert.equal((await configure(bob, "off")).status, 200);
  assert.equal((await send(alice, "bob")).status, 403);
  assert.equal((await bob("/api/messages/alice")).data.messages.length, 3);
  assert.equal((await configure(bob, "everyone")).status, 200);
  assert.equal((await send(other, "bob", "Allowed with Everyone")).status, 201);
  assert.equal(await unread(bob), 2);
  assert.equal((await bob("/api/users/alice/relate", "POST", { action: "block" })).status, 200);
  assert.equal(await unread(bob), 1);
  assert.equal((await bob("/api/messages")).data.conversations.find((item) => item.handle === "alice").unread, false);
  assert.equal((await configure(alice, "everyone")).status, 200);
  assert.equal((await send(alice, "bob")).status, 403);
  assert.equal((await send(bob, "alice")).status, 403);

  const options = { id, source: "fr", target: "en" };
  assert.equal((await other("/api/message-translation", "POST", options)).status, 404);
  assert.equal(read.length, 0);
  assert.equal((await bob("/api/message-translation", "POST", options)).data.text, "Hello from Canada");
  assert.deepEqual(read, [{ q: "Bonjour du Canada", source: "fr", target: "en", format: "text" }]);
  assert.equal((await bob("/api/messages/alice")).data.messages[0].body, "Bonjour du Canada");

  const report = { targetType: "message", messageId: id, category: "spam" };
  assert.equal((await other("/api/reports", "POST", report)).status, 404);
  assert.equal((await alice("/api/reports", "POST", report)).status, 404);
  assert.equal((await bob("/api/reports", "POST", report)).status, 201);
  assert.equal((await bob("/api/reports", "POST", report)).status, 404);
  assert.equal((await bob("/api/moderation")).status, 403);
  const queue = (await mod("/api/moderation")).data.reports;
  assert.equal(queue.length, 1);
  assert.equal(queue[0].message_evidence, "Bonjour du Canada");
  assert.equal((await mod(`/api/moderation/${queue[0].id}`, "POST", { action: "dismiss", note: "Local test only" })).status, 200);
  assert.equal((await bob("/api/reports")).data.reports[0].outcome, "Dismissed");

  const exported = await bob("/api/export");
  assert.equal(exported.data.directMessages.length, 4);
  assert.equal((await alice("/api/account", "DELETE", { password: "test-app-password1", confirmed: true })).status, 200);
  assert.equal((await bob("/api/export")).data.directMessages.length, 1);
  assert.equal((await bob("/api/messages/alice")).status, 404);
  console.log("Direct messaging integration checks passed.");
} finally {
  child.kill();
  await new Promise((resolve) => child.exitCode === null ? child.once("exit", resolve) : resolve());
  await new Promise((resolve) => translator.close(resolve));
  await rm(data, { recursive: true, force: true });
}
