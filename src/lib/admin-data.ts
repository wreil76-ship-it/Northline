import { sql, sqlOne } from "./db";
import { avatarUrl } from "./avatar-url";

const PAGE_SIZE = 20;
const PRIVATE_KEYS = [
  "email",
  "password",
  "password_hash",
  "passwordHash",
  "ip",
  "ip_address",
  "ipAddress",
  "user_agent",
  "userAgent",
  "device",
];

export type AdminStats = {
  totalMembers: number;
  signups24h: number;
  signups7d: number;
  signups30d: number;
  totalPosts: number;
  openReports: number;
};

export type DailySignup = {
  day: string;
  signups: number;
};

export type AdminMember = {
  handle: string;
  displayName: string;
  avatarColor: string;
  avatarId: string | null;
  avatarUrl: string | null;
  joinedAt: string;
  postCount: number;
  status: "active" | "suspended";
  self: boolean;
};

export type AdminReport = {
  id: string;
  category: string;
  status: string;
  targetType: string;
  reporterHandle: string;
  targetHandle: string | null;
  createdAt: string;
};

export type MemberQuery = {
  q: string;
  status: "all" | "active" | "suspended";
  page: number;
};

function asCount(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

export function parseMemberQuery(url: URL): MemberQuery {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 50);
  const statusRaw = url.searchParams.get("status") ?? "all";
  const status = statusRaw === "active" || statusRaw === "suspended" ? statusRaw : "all";
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  return { q, status, page };
}

export async function reportsTableExists(): Promise<boolean> {
  const row = await sqlOne<{ exists: boolean }>(
    `select exists (
       select 1 from information_schema.tables
       where table_schema = 'public' and table_name = 'reports'
     ) as exists`,
  );
  return Boolean(row?.exists);
}

export async function loadAdminStats(): Promise<AdminStats> {
  const reportsExist = await reportsTableExists();
  const row = await sqlOne<{
    total_members: string;
    signups_24h: string;
    signups_7d: string;
    signups_30d: string;
    total_posts: string;
    open_reports: string;
  }>(
    `select
       (select count(*) from users)::text as total_members,
       (select count(*) from users where created_at >= now() - interval '24 hours')::text as signups_24h,
       (select count(*) from users where created_at >= now() - interval '7 days')::text as signups_7d,
       (select count(*) from users where created_at >= now() - interval '30 days')::text as signups_30d,
       (select count(*) from posts where removed = false)::text as total_posts,
       ${
         reportsExist
           ? "(select count(*) from reports where status in ('open', 'reviewing'))::text"
           : "'0'"
       } as open_reports`,
  );
  return {
    totalMembers: asCount(row?.total_members),
    signups24h: asCount(row?.signups_24h),
    signups7d: asCount(row?.signups_7d),
    signups30d: asCount(row?.signups_30d),
    totalPosts: asCount(row?.total_posts),
    openReports: asCount(row?.open_reports),
  };
}

export async function loadDailySignups(days = 14): Promise<DailySignup[]> {
  const rows = await sql<{ day: string; signups: string }>(
    `select to_char(d.day, 'YYYY-MM-DD') as day, count(u.id)::text as signups
     from generate_series(
       (current_date - ($1::int - 1) * interval '1 day')::date,
       current_date::date,
       interval '1 day'
     ) as d(day)
     left join users u
       on u.created_at >= d.day
      and u.created_at < d.day + interval '1 day'
     group by d.day
     order by d.day`,
    [days],
  );
  return rows.map((row) => ({ day: row.day, signups: asCount(row.signups) }));
}

export async function loadAdminMembers(
  query: MemberQuery,
  viewerId: string,
): Promise<{ members: AdminMember[]; total: number; page: number; pageSize: number }> {
  const pattern = query.q ? likePattern(query.q) : "";
  const filters = `
    where ($1 = '' or u.handle ilike $2 escape '\\' or u.display_name ilike $2 escape '\\')
      and (
        $3 = 'all'
        or ($3 = 'active' and u.suspended = false)
        or ($3 = 'suspended' and u.suspended = true)
      )
  `;
  const totalRow = await sqlOne<{ total: string }>(
    `select count(*)::text as total from users u ${filters}`,
    [query.q, pattern, query.status],
  );
  const offset = (query.page - 1) * PAGE_SIZE;
  const rows = await sql<{
    handle: string;
    display_name: string;
    avatar_color: string;
    avatar_id: string | null;
    created_at: string;
    post_count: string;
    suspended: boolean;
    id: string;
  }>(
    `select u.id, u.handle, u.display_name, u.avatar_color, u.avatar_id, u.created_at, u.suspended,
            (select count(*) from posts p where p.author_id = u.id and p.removed = false)::text as post_count
     from users u
     ${filters}
     order by u.created_at desc, u.handle asc
     limit $4 offset $5`,
    [query.q, pattern, query.status, PAGE_SIZE, offset],
  );
  return {
    members: rows.map((row) => ({
      handle: row.handle,
      displayName: row.display_name,
      avatarColor: row.avatar_color,
      avatarId: row.avatar_id,
      avatarUrl: avatarUrl(row.handle, row.avatar_id),
      joinedAt: row.created_at,
      postCount: asCount(row.post_count),
      status: row.suspended ? "suspended" : "active",
      self: row.id === viewerId,
    })),
    total: asCount(totalRow?.total),
    page: query.page,
    pageSize: PAGE_SIZE,
  };
}

export async function loadOpenReports(): Promise<AdminReport[]> {
  if (!(await reportsTableExists())) return [];
  const rows = await sql<{
    id: string;
    category: string;
    status: string;
    target_type: string;
    reporter_handle: string;
    target_handle: string | null;
    created_at: string;
  }>(
    `select r.id, r.category, r.status, r.target_type, r.created_at,
            reporter.handle as reporter_handle,
            target.handle as target_handle
     from reports r
     join users reporter on reporter.id = r.reporter_id
     left join users target on target.id = r.target_user_id
     where r.status in ('open', 'reviewing') and r.category<>'child_safety'
       and not exists(select 1 from posts held where held.id=r.target_post_id and held.safety_quarantined)
       and not exists(select 1 from direct_messages held where held.id=r.message_id and held.safety_quarantined) and not exists(select 1 from media held where held.id=r.community_gif_media_id and held.safety_quarantined) and not exists(select 1 from community_gifs cg where cg.media_id=r.community_gif_media_id and cg.safety_reported) and not exists(select 1 from media pm where pm.id=r.podcast_media_id and pm.safety_quarantined) and not exists(select 1 from podcast_episodes pe where pe.media_id=r.podcast_media_id and pe.safety_reported)
     order by r.created_at desc
     limit 50`,
  );
  return rows.map((row) => ({
    id: row.id,
    category: row.category,
    status: row.status,
    targetType: row.target_type,
    reporterHandle: row.reporter_handle,
    targetHandle: row.target_handle,
    createdAt: row.created_at,
  }));
}

export function assertPublicAdminPayload(payload: unknown): void {
  const stack = [payload];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || typeof current !== "object") continue;
    if (Array.isArray(current)) {
      stack.push(...current);
      continue;
    }
    for (const [key, value] of Object.entries(current)) {
      if (PRIVATE_KEYS.includes(key)) {
        throw new Error("Admin payload included a private field.");
      }
      if (value && typeof value === "object") stack.push(value);
    }
  }
}
