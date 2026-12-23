export type DmPolicy = "following" | "everyone" | "off";
export type DirectMessage = { id: string; body: string; outgoing: boolean; unread?: boolean; createdAt: string };
export type DmPerson = { handle: string; displayName: string; founderBadge?: boolean; avatarUrl: string | null; avatarColor: string };
export type DmInboxEntry = DmPerson & { updatedAt: string; unread: boolean };
export const DM_MAX = 2000;
export const DM_LANGUAGES = {
  en: "English", fr: "French", es: "Spanish", ar: "Arabic", de: "German", hi: "Hindi",
  it: "Italian", ja: "Japanese", ko: "Korean", nl: "Dutch", pl: "Polish",
  pt: "Portuguese", ru: "Russian", tr: "Turkish", uk: "Ukrainian", zh: "Chinese",
} as const;
export type DmLanguage = keyof typeof DM_LANGUAGES;
export const isDmLanguage = (s: unknown): s is DmLanguage =>
  typeof s === "string" && Object.hasOwn(DM_LANGUAGES, s);
