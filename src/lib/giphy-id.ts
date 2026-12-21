export const GIPHY_RATING = "pg-13";
export const GIPHY_MEDIA_CSP = "https://i.giphy.com https://media.giphy.com " +
  Array.from({ length: 10 }, (_, i) => `https://media${i}.giphy.com`).join(" ");

export function isGiphyId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9]{4,32}$/.test(value);
}

export function giphyMediaUrl(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password &&
      /^(i|media[0-9]?)\.giphy\.com$/.test(url.hostname)) return value;
  } catch { /* Unavailable rendition. */ }
}
