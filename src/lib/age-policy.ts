import type { SessionUser } from "./auth";
export type AgeBand = "unknown" | "teen" | "adult" | "ineligible";
export type AgePolicy = { enabled: boolean; access: "normal" | "declare" | "teen" | "ineligible"; canRedeclare: boolean };
export type AgeDeclaration = { band: Exclude<AgeBand, "unknown">; adultEligibleOn: string | null };
export const agePolicyEnabled = () => process.env.GIVER_YOUTH_SAFETY === "1";
const day = (now: Date) => now.toISOString().slice(0, 10);

/** Process date once, never log or persist it. Store only band and,
 * for teens, the first month after their eighteenth birthday.
 */
export function parseAgeDeclaration(value: unknown, now = new Date()): AgeDeclaration | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const candidate = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(candidate.getTime()) || day(candidate) !== value || value > day(now)) return null;
  const [year, month, date] = value.split("-").map(Number);
  let age = now.getUTCFullYear() - year;
  if (now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < date)) age--;
  if (age < 0 || age > 130) return null;
  if (age < 13) return { band: "ineligible", adultEligibleOn: null };
  if (age >= 18) return { band: "adult", adultEligibleOn: null };
  return { band: "teen", adultEligibleOn: day(new Date(Date.UTC(year + 18, month, 1))) };
}
export function ownAgePolicy(user: Pick<SessionUser, "age_band" | "adult_eligible_on" | "age_gate_active">, now = new Date()): AgePolicy {
  // Known minors stay restricted even when the rollout is paused.
  if (user.age_band === "ineligible") return { enabled: true, access: "ineligible", canRedeclare: false };
  if (user.age_band === "teen") return {
    enabled: true, access: "teen",
    canRedeclare: Boolean(agePolicyEnabled() && user.adult_eligible_on && user.adult_eligible_on <= day(now)),
  };
  if (!agePolicyEnabled()) return user.age_gate_active && user.age_band !== "adult"
    ? { enabled: true, access: "declare", canRedeclare: false }
    : { enabled: false, access: "normal", canRedeclare: false };
  if (user.age_band === "adult") return { enabled: true, access: "normal", canRedeclare: false };
  return { enabled: true, access: "declare", canRedeclare: true };
}
export const ageRestricted = (user: Pick<SessionUser, "age_band" | "adult_eligible_on" | "age_gate_active">) => ownAgePolicy(user).access !== "normal";
export const adultContactSql = (alias: string) => agePolicyEnabled() ? `${alias}.age_band = 'adult'` : `(${alias}.age_band = 'adult' or (${alias}.age_band = 'unknown' and not exists (select 1 from youth_policy_latch)))`;
// Unknown legacy accounts are not discoverable during or after rollout.
export const publicAgeSql = adultContactSql;
const ACCOUNT_API = new Set([
  "GET /api/me", "GET /api/age/policy", "POST /api/age/declaration",
  "POST /api/auth/login", "POST /api/auth/logout", "POST /api/auth/signup",
  "POST /api/auth/reset", "GET /api/auth/forgot", "POST /api/auth/forgot",
  "DELETE /api/account", "GET /api/export", "GET /api/health",
  "GET /api/recovery-codes", "POST /api/recovery-codes",
]);
export function restrictedPathAllowed(method: string, path: string, access: AgePolicy["access"]): boolean {
  if (access === "normal") return true;
  if (!path.startsWith("/api/") && path !== "/api") return method === "GET" || method === "HEAD"
    ? ["/", "/charter", "/support", "/reset-password", "/robots.txt", "/sitemap.xml", "/apple-touch-icon.png", "/icons/icon-192.png", "/icons/icon-512.png"].includes(path)
    : false;
  if (ACCOUNT_API.has(method + " " + path)) return true;
  return access === "teen" && ((method === "GET" && ["/api/youth/feed", "/api/youth/report"].includes(path)) || (method === "POST" && path === "/api/youth/report"));
}
