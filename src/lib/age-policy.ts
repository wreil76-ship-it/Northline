import type { SessionUser } from "./auth";
export type AgeBand = "unknown" | "adult" | "ineligible";
export type AgePolicy = { enabled: boolean; access: "normal" | "declare" | "ineligible"; canRedeclare: boolean };
export const agePolicyEnabled = () => process.env.GIVER_ADULT_ELIGIBILITY === "1";
export function parseAgeDeclaration(value: unknown): Exclude<AgeBand,"unknown"> | null {
  return value === "adult" || value === "ineligible" ? value : null;
}
export function ownAgePolicy(user: Pick<SessionUser,"age_band" | "age_gate_active">): AgePolicy {
  if (user.age_band === "ineligible") return {enabled:true,access:"ineligible",canRedeclare:false};
  if (user.age_band === "adult") return {enabled:agePolicyEnabled() || Boolean(user.age_gate_active),access:"normal",canRedeclare:false};
  const enabled = agePolicyEnabled();
  return enabled || user.age_gate_active ? {enabled:true,access:"declare",canRedeclare:enabled} : {enabled:false,access:"normal",canRedeclare:false};
}
export const ageRestricted = (user: Pick<SessionUser,"age_band" | "age_gate_active">) => ownAgePolicy(user).access !== "normal";
export const adultContactSql = (alias: string) => agePolicyEnabled() ? `${alias}.age_band = 'adult'` : `(${alias}.age_band = 'adult' or (${alias}.age_band = 'unknown' and not exists (select 1 from adult_policy_latch)))`;
export const publicAgeSql = adultContactSql;
const ACCOUNT_API = new Set(["GET /api/me","GET /api/age/policy","POST /api/age/declaration","POST /api/auth/login","POST /api/auth/logout","POST /api/auth/signup","POST /api/auth/reset","GET /api/auth/forgot","POST /api/auth/forgot","DELETE /api/account","GET /api/export","GET /api/health","GET /api/recovery-codes","POST /api/recovery-codes"]);
export function restrictedPathAllowed(method:string,path:string,access:AgePolicy["access"]): boolean {
  if(access==="normal")return true;
  if(!path.startsWith("/api/") && path!=="/api")return (method==="GET"||method==="HEAD") && ["/","/charter","/support","/reset-password","/robots.txt","/sitemap.xml","/apple-touch-icon.png","/icons/icon-192.png","/icons/icon-512.png"].includes(path);
  return ACCOUNT_API.has(method+" "+path);
}
