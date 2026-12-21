import { GiphyFetch } from "@giphy/js-fetch-api";
import { api } from "./client";
import { GIPHY_RATING } from "./giphy-id";

export type GiphyGif = Awaited<ReturnType<GiphyFetch["gif"]>>["data"];
let client: Promise<GiphyFetch | null> | undefined;

export function gifClient() {
  if (typeof window === "undefined") return Promise.resolve(null);
  client ??= api<{ key: string | null }>("/api/giphy/config").then(({ key }) => {
    if (!key) client = undefined;
    return key ? new GiphyFetch(key, { rating: GIPHY_RATING }) : null;
  }).catch((error) => {
    client = undefined;
    throw error;
  });
  return client;
}

export function isAllowedGif(gif: GiphyGif): boolean {
  return ["g", "pg", "pg-13", "y"].includes(gif.rating?.toLowerCase());
}

// Coalesce visible feed cards into small SDK requests, without keeping any
// additional cache of GIPHY responses or URLs.
type ResolveGif = { resolve: (gif: GiphyGif | null) => void; reject: (error: unknown) => void };
const pending = new Map<string, ResolveGif[]>();
let timer: ReturnType<typeof setTimeout> | undefined;

export function getVisibleGif(id: string): Promise<GiphyGif | null> {
  return new Promise((resolve, reject) => {
    const checks = pending.get(id) ?? [];
    checks.push({ resolve, reject });
    pending.set(id, checks);
    timer ??= setTimeout(flush, 60);
  });
}

async function flush() {
  timer = undefined;
  const requests = new Map(pending);
  pending.clear();
  try {
    const sdk = await gifClient();
    const ids = [...requests.keys()];
    const gifs = new Map<string, GiphyGif>();
    if (sdk) {
      for (let index = 0; index < ids.length; index += 20) {
        const result = await sdk.gifs(ids.slice(index, index + 20));
        for (const gif of result.data) if (isAllowedGif(gif)) gifs.set(String(gif.id), gif);
      }
    }
    for (const [id, listeners] of requests) for (const listener of listeners) listener.resolve(gifs.get(id) ?? null);
  } catch (error) {
    for (const listeners of requests.values()) for (const listener of listeners) listener.reject(error);
  }
}
