export const REPORT_CATEGORIES = [
  ["child_safety", "Child Safety / Sexual Exploitation"],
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
  "child_safety", "threats", "doxxing", "nonconsensual_intimate_imagery", "graphic_violence",
]);

export const CHILD_SAFETY_REPORT_CATEGORY = "child_safety";
export const CHILD_SAFETY_REPORT_WARNING = "Report the existing post, profile or message. Do not quote, download, attach, save or forward suspected abusive material. If a child is in immediate danger, contact emergency services.";
