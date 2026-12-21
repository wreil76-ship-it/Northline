import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const DEFAULT_API_BASE = "https://api.giphy.com";
const GIPHY_MEDIA_HOST = /^(?:i\.giphy\.com|media(?:[0-9]{1,2})?\.giphy\.com)$/;
const GIF_ID_RE = /^[A-Za-z0-9]{4,32}$/;
const MAX_QUERY = 50;
const MAX_OFFSET = 499;
const LIST_LIMIT = 24;
const PREVIEW_MAX_BYTES = 4 * 1024 * 1024;
const DOWNLOAD_MAX_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 10 * 60_000;
const RATING = "pg-13";

export type GiphyGif = {
  id: string;
  title: string;
  previewUrl: string;
  width: number;
  height: number;
};

type CachedGif = {
  id: string;
  title: string;
  previewRemoteUrl: string;
  downloadRemoteUrl: string;
  width: number;
  height: number;
  expires: number;
};

type GiphyImage = {
  url?: string;
  width?: string;
  height?: string;
};

type GiphyItem = {
  id?: string;
  title?: string;
  images?: Record<string, GiphyImage | undefined>;
};

const gifCache = new Map<string, CachedGif>();

export function giphyApiKey(): string {
  return process.env.GIPHY_API_KEY?.trim() ?? "";
}

export function giphyConfigured(): boolean {
  // The current proxy and media storage are for local mock testing only.
  return process.env.NODE_ENV !== "production" && mockApiOrigin() !== null && giphyApiKey() !== "";
}

export function unconfiguredPayload() {
  return {
    configured: false,
    gifs: [] as GiphyGif[],
    message: "GIF search is not available right now. You can still upload images and GIFs.",
  };
}

function mockApiOrigin(): string | null {
  const raw = process.env.GIPHY_API_BASE?.trim() ?? "";
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") return null;
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function giphyApiBase(): string {
  return mockApiOrigin() ?? DEFAULT_API_BASE;
}

export function sanitizeGifId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return GIF_ID_RE.test(id) ? id : null;
}

export function sanitizeGifQuery(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_QUERY);
}

export function sanitizeOffset(value: unknown): number {
  const raw = typeof value === "string" || typeof value === "number" ? Number(value) : 0;
  if (!Number.isFinite(raw) || raw < 0) return 0;
  return Math.min(MAX_OFFSET, Math.floor(raw));
}

function hostnameAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (GIPHY_MEDIA_HOST.test(host)) return true;
  const mock = mockApiOrigin();
  if (!mock) return false;
  try {
    return new URL(mock).hostname.toLowerCase() === host;
  } catch {
    return false;
  }
}

export function isAllowedGiphyMediaUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.hash) return false;

  const mock = mockApiOrigin();
  if (mock && url.origin === mock) {
    return url.pathname.startsWith("/") && !url.pathname.includes("..");
  }

  if (url.protocol !== "https:") return false;
  if (url.port && url.port !== "443") return false;
  if (!hostnameAllowed(url.hostname)) return false;
  if (isIP(url.hostname)) return false;
  if (!url.pathname || url.pathname.includes("..")) return false;
  return true;
}

function isPrivateIp(ip: string): boolean {
  if (ip === "::1" || ip === "0.0.0.0") return true;
  if (ip.startsWith("127.") || ip.startsWith("10.") || ip.startsWith("192.168.") || ip.startsWith("169.254.")) {
    return true;
  }
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return isPrivateIp(mapped[1]);
  const parts = ip.split(".").map(Number);
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  const lower = ip.toLowerCase();
  return lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:");
}

async function assertPublicGiphyHost(url: URL): Promise<void> {
  const mock = mockApiOrigin();
  if (mock && url.origin === mock) return;
  if (isIP(url.hostname)) {
    throw new Error("Blocked media host.");
  }
  const records = await lookup(url.hostname, { all: true });
  if (records.length === 0) throw new Error("Blocked media host.");
  for (const record of records) {
    if (isPrivateIp(record.address)) throw new Error("Blocked media host.");
  }
}

function pickImage(images: Record<string, GiphyImage | undefined> | undefined, keys: string[]): GiphyImage | null {
  if (!images) return null;
  for (const key of keys) {
    const image = images[key];
    if (image?.url && isAllowedGiphyMediaUrl(image.url)) return image;
  }
  return null;
}

function rememberGif(item: GiphyItem): CachedGif | null {
  const id = sanitizeGifId(item.id);
  if (!id) return null;
  const preview = pickImage(item.images, [
    "fixed_width",
    "fixed_width_small",
    "preview_gif",
    "downsized",
    "downsized_medium",
    "original",
  ]);
  const download = pickImage(item.images, [
    "downsized",
    "downsized_medium",
    "fixed_height",
    "fixed_width",
    "original",
  ]);
  if (!preview?.url || !download?.url) return null;
  const width = Number(preview.width ?? download.width ?? 0) || 0;
  const height = Number(preview.height ?? download.height ?? 0) || 0;
  const cached: CachedGif = {
    id,
    title: typeof item.title === "string" ? item.title.slice(0, 140) : "",
    previewRemoteUrl: preview.url,
    downloadRemoteUrl: download.url,
    width,
    height,
    expires: Date.now() + CACHE_TTL_MS,
  };
  gifCache.set(id, cached);
  if (gifCache.size > 500) {
    const oldest = gifCache.keys().next().value;
    if (oldest) gifCache.delete(oldest);
  }
  return cached;
}

function publicGif(cached: CachedGif): GiphyGif {
  return {
    id: cached.id,
    title: cached.title,
    previewUrl: `/api/giphy/preview/${cached.id}`,
    width: cached.width,
    height: cached.height,
  };
}

async function giphyGet(path: string, params: Record<string, string>): Promise<unknown> {
  const key = giphyApiKey();
  if (!key) throw new Error("GIPHY is not configured.");
  const url = new URL(path, `${giphyApiBase()}/`);
  url.searchParams.set("api_key", key);
  url.searchParams.set("rating", RATING);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }
  const response = await fetch(url, {
    method: "GET",
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error("GIPHY request failed.");
  }
  return response.json();
}

function mapList(payload: unknown): GiphyGif[] {
  const data = payload && typeof payload === "object" && "data" in payload ? (payload as { data: unknown }).data : null;
  if (!Array.isArray(data)) return [];
  const gifs: GiphyGif[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const cached = rememberGif(item as GiphyItem);
    if (cached) gifs.push(publicGif(cached));
  }
  return gifs;
}

export async function listTrendingGifs(offset = 0): Promise<GiphyGif[]> {
  const payload = await giphyGet("v1/gifs/trending", {
    limit: String(LIST_LIMIT),
    offset: String(sanitizeOffset(offset)),
  });
  return mapList(payload);
}

export async function searchGifs(query: string, offset = 0): Promise<GiphyGif[]> {
  const q = sanitizeGifQuery(query);
  if (!q) return [];
  const payload = await giphyGet("v1/gifs/search", {
    q,
    limit: String(LIST_LIMIT),
    offset: String(sanitizeOffset(offset)),
    lang: "en",
  });
  return mapList(payload);
}

async function loadGif(id: string): Promise<CachedGif | null> {
  const cached = gifCache.get(id);
  if (cached && cached.expires > Date.now()) return cached;
  const payload = await giphyGet(`v1/gifs/${id}`, {});
  const data =
    payload && typeof payload === "object" && "data" in payload ? (payload as { data: unknown }).data : null;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  return rememberGif(data as GiphyItem);
}

async function readLimited(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function sniffImageMime(bytes: Buffer, headerType: string): string | null {
  const type = headerType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (bytes.length >= 6 && bytes.subarray(0, 6).toString("ascii").startsWith("GIF8")) return "image/gif";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (type === "image/gif" || type === "image/webp" || type === "image/png" || type === "image/jpeg") return type;
  return null;
}

export async function fetchAllowedMedia(
  rawUrl: string,
  maxBytes = PREVIEW_MAX_BYTES,
): Promise<{ bytes: Buffer; mime: string } | null> {
  let current = rawUrl;
  for (let hop = 0; hop < 4; hop += 1) {
    if (!isAllowedGiphyMediaUrl(current)) return null;
    const url = new URL(current);
    await assertPublicGiphyHost(url);
    const response = await fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
      headers: { accept: "image/gif,image/webp,image/png,image/jpeg,image/*;q=0.8" },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return null;
      current = new URL(location, url).toString();
      continue;
    }
    if (!response.ok) return null;
    const bytes = await readLimited(response, maxBytes);
    if (!bytes || bytes.length === 0) return null;
    const mime = sniffImageMime(bytes, response.headers.get("content-type") ?? "");
    if (!mime) return null;
    return { bytes, mime };
  }
  return null;
}

export async function fetchGifPreview(id: string): Promise<{ bytes: Buffer; mime: string } | null> {
  const gif = await loadGif(id);
  if (!gif) return null;
  return fetchAllowedMedia(gif.previewRemoteUrl, PREVIEW_MAX_BYTES);
}

export async function fetchGifDownload(id: string): Promise<{ bytes: Buffer; mime: string; title: string } | null> {
  const gif = await loadGif(id);
  if (!gif) return null;
  const media = await fetchAllowedMedia(gif.downloadRemoteUrl, DOWNLOAD_MAX_BYTES);
  if (!media) return null;
  return { ...media, title: gif.title };
}
