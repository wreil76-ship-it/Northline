import { sql } from "./db";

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

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return request.headers.get("x-real-ip")?.trim() || "local";
}
