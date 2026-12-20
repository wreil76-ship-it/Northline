import { sql } from "./db";

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-f:]+$/i;

export async function hitRateLimit(bucket: string, limit: number, windowMs: number): Promise<boolean> {
  const since = new Date(Date.now() - windowMs).toISOString();
  const rows = await sql<{ n: string }>(
    "select count(*)::text as n from rate_events where bucket = $1 and created_at > $2",
    [bucket, since],
  );
  const count = Number(rows[0]?.n ?? 0);
  if (count >= limit) return true;
  await sql("insert into rate_events (bucket) values ($1)", [bucket]);
  if (Math.random() < 0.02) {
    await sql("delete from rate_events where created_at < now() - interval '1 day'");
  }
  return false;
}

function usableIp(value: string): boolean {
  return value.length > 0 && value.length <= 45 && (IPV4.test(value) || IPV6.test(value));
}

export function clientIp(request: Request): string {
  // Only the published host is trusted to set proxy headers. Use the last
  // forwarded hop so a client-supplied prefix cannot choose the bucket.
  const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
  if (published) {
    const hops = (request.headers.get("x-forwarded-for") ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const candidate = hops.at(-1) || request.headers.get("x-real-ip")?.trim() || "";
    if (usableIp(candidate)) return candidate;
  }
  return "local";
}
