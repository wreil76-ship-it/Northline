import { hashToken } from "./crypto";
import { rateLimitRetryAfter } from "./rate-limit";

const HOST = "https://youtube.googleapis.com/youtube/v3/videos";
const ID = /^[A-Za-z0-9_-]{11}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type YouTubeEligibility = { id: string; permitted: boolean; madeForKids: boolean | null; embeddable: boolean | null; ageRestricted: boolean | null };
export function validVideoID(id: unknown): id is string {
  return typeof id === "string" && id.length === 11 && ID.test(id);
}
export function denied(id: string): YouTubeEligibility {
  return { id, permitted: false, madeForKids: null, embeddable: null, ageRestricted: null };
}
type Config = { key: string; dailyLimit: number };
function configuredFor(memberID: string): Config | null {
  if (process.env.YOUTUBE_EMBEDS_ENABLED !== "1") return null;
  const key = process.env.YOUTUBE_DATA_API_KEY?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) return null;
  // No verified age field exists. Permit only independently verified adult
  // pilot members, identified by immutable UUIDs, never a client assertion.
  const adults = (process.env.YOUTUBE_ADULT_MEMBER_IDS ?? "").split(",").map(v => v.trim().toLowerCase()).filter(Boolean);
  if (!UUID.test(memberID) || !adults.length || adults.some(v => !UUID.test(v)) || !adults.includes(memberID)) return null;
  const limit = process.env.YOUTUBE_DAILY_LOOKUP_LIMIT?.trim();
  const dailyLimit = limit ? Number(limit) : 500;
  if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 500) return null;
  return { key, dailyLimit };
}
export function youtubeEmbedsEnabled(memberID: string) { return configuredFor(memberID) !== null; }
function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

// ytAgeRestricted is YouTube's only documented ytRating enum. Its absence
// in a valid contentDetails part is normal. Require the requested duration
// so an incomplete part cannot be mistaken for an unrestricted result.
export function evaluateVideoResponse(id: string, data: unknown): YouTubeEligibility {
  const response = object(data);
  if (!response || !Array.isArray(response.items) || response.items.length !== 1 || Object.hasOwn(response, "error")) return denied(id);
  const item = object(response.items[0]);
  if (!item || item.id !== id) return denied(id);
  const status = object(item.status), details = object(item.contentDetails);
  if (!status || !details || typeof details.duration !== "string" || !details.duration.length) return denied(id);
  if (status.uploadStatus !== "processed" || (status.privacyStatus !== "public" && status.privacyStatus !== "unlisted")
      || status.madeForKids !== false || status.embeddable !== true) return denied(id);
  if (Object.hasOwn(details, "contentRating")) {
    const ratings = object(details.contentRating);
    if (!ratings || Object.hasOwn(ratings, "ytRating")) return denied(id);
  }
  return { id, permitted: true, madeForKids: false, embeddable: true, ageRestricted: false };
}

const cache = new Map<string, { result: YouTubeEligibility; until: number; cleanup: ReturnType<typeof setTimeout> }>();
const inFlight = new Map<string, Promise<YouTubeEligibility>>();
function removeCached(id: string) {
  const entry = cache.get(id);
  if (entry) clearTimeout(entry.cleanup);
  cache.delete(id);
}
function remembered(id: string, result: YouTubeEligibility) {
  const ttl = result.permitted ? 60_000 : 30_000;
  removeCached(id);
  while (cache.size >= 256) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    removeCached(oldest);
  }
  const cleanup = setTimeout(() => removeCached(id), ttl);
  cleanup.unref?.();
  cache.set(id, { result, until: Date.now() + ttl, cleanup });
}
async function limitedJSON(response: Response): Promise<unknown> {
  const length = response.headers.get("content-length");
  if ((length && Number(length) > 16_384) || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Invalid response");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 16_384) throw new Error("Invalid response");
      chunks.push(next.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
async function fetchDecision(id: string, config: Config): Promise<YouTubeEligibility> {
  // Atomic shared rolling budgets, including failed provider requests.
  if (await rateLimitRetryAfter([
    { bucket: "youtube-provider-minute", limit: 20, windowMs: 60_000 },
    { bucket: "youtube-provider-24h", limit: config.dailyLimit, windowMs: 86_400_000 },
  ]) !== null) return denied(id);
  const url = new URL(HOST);
  url.searchParams.set("part", "id,status,contentDetails");
  url.searchParams.set("fields", "items(id,status(uploadStatus,privacyStatus,embeddable,madeForKids),contentDetails(duration,contentRating(ytRating)))");
  url.searchParams.set("id", id);
  try {
    // Fixed endpoint; only canonical video ID, minimal fields and secret
    // provider key. No member info, cookies, user IP, post text or posted URL.
    const response = await fetch(url, {
      method: "GET", cache: "no-store", redirect: "error",
      headers: { accept: "application/json", "x-goog-api-key": config.key },
      signal: AbortSignal.timeout(4_000),
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      return denied(id);
    }
    const result = evaluateVideoResponse(id, await limitedJSON(response));
    remembered(id, result);
    return result;
  } catch { return denied(id); } // Never log provider response or secrets.
}

export async function resolveYouTubeEligibility(memberID: string, id: string): Promise<YouTubeEligibility> {
  const config = configuredFor(memberID);
  if (!config || !validVideoID(id)) return denied(id);
  try {
    if (await rateLimitRetryAfter([
      { bucket: "youtube-viewer:" + hashToken(memberID), limit: 30, windowMs: 60_000 },
    ]) !== null) return denied(id);
    const entry = cache.get(id);
    if (entry && entry.until > Date.now()) return entry.result;
    if (entry) removeCached(id);
    const pending = inFlight.get(id);
    if (pending) return await pending;
    if (inFlight.size >= 16) return denied(id);
    const work = fetchDecision(id, config).catch(() => denied(id));
    inFlight.set(id, work);
    try { return await work; }
    finally { if (inFlight.get(id) === work) inFlight.delete(id); }
  } catch { return denied(id); }
}
