import { hashToken } from "./crypto";
import { sql, withTransaction } from "./db";

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-f:]+$/i;

export type RateRule = { bucket: string; limit: number; windowMs: number };

// Keep the original rolling windows. Lock a row per bucket so two simultaneous
// requests cannot both see the last slot as available. Lock all requested
// buckets in a stable order and consume none if any rule denies the request.
// The lock table contains only a digest and last activity timestamp.
export async function rateLimitRetryAfter(rules: RateRule[]): Promise<number | null> {
  if (rules.length === 0) return null;
  if (new Set(rules.map((rule) => rule.bucket)).size !== rules.length) {
    throw new Error("Duplicate rate-limit bucket");
  }
  const ordered = rules.map((rule) => ({ ...rule, digest: hashToken(rule.bucket) }))
    .sort((a, b) => a.digest.localeCompare(b.digest));
  const retry = await withTransaction(async (query) => {
    for (const rule of ordered) {
      await query(
        `insert into rate_limit_locks (bucket_hash) values ($1)
         on conflict (bucket_hash) do update set touched_at = clock_timestamp()`,
        [rule.digest],
      );
    }
    let retryAfter = 0;
    for (const rule of ordered) {
      // OFFSET finds the limit-th newest event. It is the last event that
      // must age out even if an older deployment allowed a larger burst.
      const rows = await query<{ retry_after: number }>(
        `select greatest(1, ceil(extract(epoch from created_at +
           ($2::double precision * interval '1 millisecond') - clock_timestamp())))::integer as retry_after
         from rate_events
         where bucket = $1 and created_at > clock_timestamp() - ($2::double precision * interval '1 millisecond')
         order by created_at desc offset $3 limit 1`,
        [rule.bucket, rule.windowMs, rule.limit - 1],
      );
      if (rows[0]) retryAfter = Math.max(retryAfter, Number(rows[0].retry_after));
    }
    if (retryAfter > 0) return retryAfter;
    for (const rule of ordered) {
      await query("insert into rate_events (bucket, created_at) values ($1, clock_timestamp())", [rule.bucket]);
    }
    return null;
  });

  if (Math.random() < 0.02) {
    // Cleanup happens after releasing the admission locks. Never turn an
    // accepted request into an error solely because housekeeping was busy.
    await sql(`delete from post_edit_history h where h.replaced_at < clock_timestamp() - interval '7 days'
      and not exists (select 1 from reports r where r.target_post_id=h.post_id)`).catch(() => undefined);
    await sql("delete from rate_events where created_at < now() - interval '1 day'").catch(() => undefined);
    await sql(
      `delete from rate_limit_locks where bucket_hash in (
         select bucket_hash from rate_limit_locks where touched_at < now() - interval '1 day'
         order by bucket_hash limit 1000 for update skip locked
       )`,
    ).catch(() => undefined);
  }
  return retry;
}

export async function hitRateLimit(bucket: string, limit: number, windowMs: number): Promise<boolean> {
  return (await rateLimitRetryAfter([{ bucket, limit, windowMs }])) !== null;
}

function usableIp(value: string): boolean {
  return value.length > 0 && value.length <= 45 && (IPV4.test(value) || IPV6.test(value));
}

function trustsProxy(): boolean {
  return (
    (process.env.CURSOR_APP_ID?.trim() ?? "") !== "" ||
    (process.env.FLY_APP_NAME?.trim() ?? "") !== "" ||
    (process.env.TRUST_PROXY?.trim() ?? "") === "1"
  );
}

export function clientIp(request: Request): string {
  if (!trustsProxy()) return "local";
  const flyIp = request.headers.get("fly-client-ip")?.trim() ?? "";
  if (usableIp(flyIp)) return flyIp;
  const hops = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const candidate = hops.at(-1) || request.headers.get("x-real-ip")?.trim() || "";
  if (usableIp(candidate)) return candidate;
  return "local";
}
