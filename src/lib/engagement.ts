import { createHmac, randomBytes } from "node:crypto";
import { sql, withTransaction, type SqlQuery } from "./db";
import { classifyEngagementSample, type EngagementFeature, type EngagementKind, type EngagementOverview } from "./engagement-types";

const COHORT = 5;
type Salt = { day: string; salt: string };
function dayOf(now: Date) { return now.toISOString().slice(0, 10); }
function previousDay(now: Date) { return dayOf(new Date(now.getTime() - 86_400_000)); }
function tokenFor(salt: string, userId: string) {
  return createHmac("sha256", salt).update(userId).digest("hex");
}

async function prune(query: SqlQuery, today: string) {
  // Preserve yesterday only, for the returning-from-yesterday count.
  await query("delete from engagement_salts where day < ($1::date - 1)", [today]);
  await query("delete from engagement_daily where day < ($1::date - 89)", [today]);
}
export async function pruneEngagement() {
  await withTransaction(query => prune(query, dayOf(new Date())));
}

export async function recordEngagement(userId: string, kind: EngagementKind, feature: EngagementFeature, now = new Date()) {
  const day = dayOf(now);
  const yesterday = previousDay(now);
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  await withTransaction(async query => {
    // Serialize with account deletion; only an existing, nonsuspended member
    // may add an estimate. No user ID is saved in any engagement table.
    const member = await query("select 1 from users where id=$1 and suspended=false for key share", [userId]);
    if (!member.length) return;
    const freshDay=await query("insert into engagement_salts(day,salt) values($1,$2) on conflict do nothing returning 1", [day, randomBytes(32).toString("hex")]);
    if(freshDay.length)await prune(query,day);
    const [salt] = await query<Salt>("select day::text,salt from engagement_salts where day=$1", [day]);
    if (!salt) return;
    const token = tokenFor(salt.salt, userId);
    const inserted = await query("insert into engagement_presence(day,token) values($1,$2) on conflict do nothing returning 1", [day, token]);
    if (inserted.length) {
      const [prior] = await query<Salt>("select day::text,salt from engagement_salts where day=$1", [yesterday]);
      const returned = prior ? (await query("select 1 from engagement_presence where day=$1 and token=$2", [yesterday, tokenFor(prior.salt, userId)])).length > 0 : false;
      await query(`insert into engagement_daily(day,members,returned_yesterday) values($1,1,$2)
        on conflict(day) do update set members=engagement_daily.members+1,returned_yesterday=engagement_daily.returned_yesterday+excluded.returned_yesterday`, [day, returned ? 1 : 0]);
    }
    // Serialize samples for this daily pseudonym. Repeated tabs cannot add
    // duplicate minutes; no per-member session counts or section names survive.
    const [presence]=await query<{last_minute:number}>("select last_minute from engagement_presence where day=$1 and token=$2 for update",[day,token]);
    if(!presence)return;
    const sample=classifyEngagementSample(presence.last_minute,minute,kind);
    if(!sample.advanced)return;
    await query("update engagement_presence set last_minute=$3 where day=$1 and token=$2",[day,token,minute]);
    if(sample.visit || sample.active)
      await query("update engagement_daily set visits=visits+$2,active_minutes=active_minutes+$3 where day=$1",[day,sample.visit?1:0,sample.active?1:0]);
    if(sample.active)await query(`insert into engagement_features(day,feature,active_minutes) values($1,$2,1)
      on conflict(day,feature) do update set active_minutes=engagement_features.active_minutes+1`, [day, feature]);
  });
}

export async function forgetEngagement(query: SqlQuery, userId: string) {
  // Called during account deletion while the user row is exclusively locked.
  const salts = await query<Salt>("select day::text,salt from engagement_salts");
  for (const salt of salts) {
    await query("delete from engagement_presence where day=$1 and token=$2", [salt.day, tokenFor(salt.salt, userId)]);
  }
  // Historical totals no longer carry member identifiers and are not altered.
}
export async function ownEngagementPresence(userId: string) {
  const salts = await sql<Salt>("select day::text,salt from engagement_salts where day >= $1::date-1", [dayOf(new Date())]);
  const days: { day: string; last_observed_utc_minute: number | null }[] = [];
  for (const salt of salts) {
    const [presence] = await sql<{ last_minute: number }>("select last_minute from engagement_presence where day=$1 and token=$2", [salt.day, tokenFor(salt.salt, userId)]);
    if (presence) days.push({ day: salt.day, last_observed_utc_minute: presence.last_minute < 0 ? null : presence.last_minute });
  }
  return days;
}

export async function engagementOverview(now = new Date()): Promise<EngagementOverview> {
  const today = dayOf(now);
  await withTransaction(query => prune(query, today));
  const daily = await sql<{day:string; members:number; returned_yesterday:number; visits:number; active_minutes:number}>(
    "select day::text,members,returned_yesterday,visits,active_minutes from engagement_daily where day between $1::date-13 and $1::date order by day", [today]);
  const features = await sql<{ feature: EngagementFeature; active_minutes: number }>(
    `select f.feature,sum(f.active_minutes)::int as active_minutes
      from engagement_features f join engagement_daily d using(day)
      where f.day between $1::date-6 and $1::date and d.members >= $2
      group by f.feature having sum(f.active_minutes) >= $2
      order by active_minutes desc, f.feature`, [today, COHORT]);
  const map = new Map(daily.map(row => [row.day, row]));
  const days = Array.from({ length: 14 }, (_, idx) => {
    const day = dayOf(new Date(now.getTime() - (13-idx)*86_400_000));
    const row = map.get(day);
    const members = row?.members ?? 0;
    return { day, members, returnedYesterday: members >= COHORT ? row!.returned_yesterday : null,
      visits: members >= COHORT ? row!.visits : null,
      averageActiveMinutes: members >= COHORT ? Math.round(row!.active_minutes / members * 10) / 10 : null,
      averageVisitMinutes: members >= COHORT && row!.visits > 0 ? Math.round(row!.active_minutes / row!.visits * 10) / 10 : null };
  });
  return { days, features: features.map(r => ({feature:r.feature,activeMinutes:r.active_minutes})), minimumCohort:COHORT };
}
