import type { DmLanguage } from "./dm-types";

export function dmTranslationEndpoint(): URL | null {
  const raw = process.env.DM_TRANSLATION_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.search || url.hash) return null;
    // Private Fly networking, or the local test service, only. Never relay DMs to a public translator.
    if (url.protocol !== "http:" || !(url.hostname.endsWith(".internal") ||
        (process.env.ALLOW_LOCAL_DM_TRANSLATION === "1" && url.hostname === "127.0.0.1"))) return null;
    if (url.pathname !== "/translate") return null;
    return url;
  } catch {
    return null;
  }
}

export async function translateDm(endpoint: URL, body: string, source: DmLanguage | "auto", target: DmLanguage) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ q: body, source, target, format: "text" }),
    signal: AbortSignal.timeout(12_000),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) return null;
  const data = await response.json() as { translatedText?: unknown };
  return typeof data.translatedText === "string" ? data.translatedText.slice(0, 8000) : null;
}
