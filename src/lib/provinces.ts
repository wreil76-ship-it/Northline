export const PROVINCES = [
  { code: "ALL", name: "All Canada" },
  { code: "ON", name: "Ontario" },
  { code: "QC", name: "Quebec" },
  { code: "BC", name: "British Columbia" },
  { code: "AB", name: "Alberta" },
  { code: "MB", name: "Manitoba" },
  { code: "SK", name: "Saskatchewan" },
  { code: "NS", name: "Nova Scotia" },
  { code: "NB", name: "New Brunswick" },
  { code: "NL", name: "Newfoundland and Labrador" },
  { code: "PE", name: "Prince Edward Island" },
  { code: "YT", name: "Yukon" },
  { code: "NT", name: "Northwest Territories" },
  { code: "NU", name: "Nunavut" },
] as const;

export type ProvinceCode = (typeof PROVINCES)[number]["code"];

export const PROVINCE_CODES = PROVINCES.filter((p) => p.code !== "ALL").map((p) => p.code);

export function provinceName(code: string | null | undefined): string {
  if (!code) return "Canada";
  return PROVINCES.find((p) => p.code === code)?.name ?? code;
}

export function isProvinceCode(value: string): boolean {
  return PROVINCE_CODES.includes(value as (typeof PROVINCE_CODES)[number]);
}
