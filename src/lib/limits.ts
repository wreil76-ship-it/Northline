function readPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim() ?? "";
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.floor(value);
}

export const SESSION_MAX_AGE_MS = readPositiveInt("SESSION_MAX_AGE_DAYS", 30) * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = readPositiveInt("SESSION_IDLE_DAYS", 7) * 24 * 60 * 60 * 1000;
export const MAX_POSTS = readPositiveInt("MAX_POSTS", 50_000);
export const MAX_MEDIA_COUNT = readPositiveInt("MAX_MEDIA_COUNT", 1_000);
export const MAX_MEDIA_BYTES = readPositiveInt("MAX_MEDIA_BYTES", 500 * 1024 * 1024);

export function sessionExpired(createdAt: string, lastSeenAt: string, now = Date.now()): boolean {
  const created = new Date(createdAt).getTime();
  const lastSeen = new Date(lastSeenAt).getTime();
  if (!Number.isFinite(created) || !Number.isFinite(lastSeen)) return true;
  return now - created > SESSION_MAX_AGE_MS || now - lastSeen > SESSION_IDLE_MS;
}
