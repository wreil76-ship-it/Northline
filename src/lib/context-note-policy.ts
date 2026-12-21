export type PublicContextNote = { id: string; body: string; sourceUrl: string; sourceDomain: string };

export function normalizeContextSource(raw: unknown): { url: string; domain: string } | null {
  if (typeof raw !== "string" || raw.length > 1000 || /[\x00-\x20\x7f]/.test(raw.trim())) return null;
  try {
    const url = new URL(raw.trim());
    const domain = url.hostname.replace(/\.$/, "");
    // Links are never fetched by Giv'er. Require a named HTTPS site and no credentials.
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !domain.includes(".") || !/[a-z]/i.test(domain) || domain.includes(":") ||
        /\.(?:local|localhost|internal|test|invalid|example)$/i.test(domain)) return null;
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_|^(fbclid|gclid|dclid|mc_cid|mc_eid)$/i.test(key)) url.searchParams.delete(key);
      if (/password|secret|token|signature|^key$|^auth$/i.test(key)) return null;
    }
    url.hash = "";
    return url.href.length <= 1000 ? { url: url.href, domain } : null;
  } catch {
    return null;
  }
}

// Reuse only with fixed query aliases p = posts, u = parent post author.
export const NOTE_ELIGIBLE = `u.visibility = 'public' and not u.suspended and not p.hidden and not p.removed
                             and p.reply_to_id is null and p.quote_of_id is null`;

export function validNoteId(id: unknown): id is string {
  return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}
