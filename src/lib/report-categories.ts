export const REPORT_CATEGORIES = [
  ["doxxing", "Doxxing / Personal Info Exposure"],
  ["harassment", "Targeted Harassment / Pile-on"],
  ["threats", "Threats / Violence"],
  ["hate", "Hate Speech / Discrimination"],
  ["sexual_content", "Explicit Sexual Content"],
  ["nonconsensual_intimate_imagery", "Nonconsensual Intimate Imagery"],
  ["graphic_violence", "Graphic Violence"],
  ["impersonation", "Impersonation"],
  ["spam", "Spam / Bot"],
] as const;

export const REPORT_CATEGORY_VALUES: ReadonlySet<string> = new Set(REPORT_CATEGORIES.map(([value]) => value));

export function reportCategoryLabel(value: string) {
  return REPORT_CATEGORIES.find(([key]) => key === value)?.[1] ?? value;
}

export const PRIORITY_REPORT_CATEGORIES: ReadonlySet<string> = new Set([
  "threats", "doxxing", "nonconsensual_intimate_imagery", "graphic_violence",
]);
