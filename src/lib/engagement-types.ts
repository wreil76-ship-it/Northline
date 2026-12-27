export const engagementFeatures = ["home", "search", "cabins", "jukebox", "news"] as const;
export type EngagementFeature = typeof engagementFeatures[number];
export type EngagementKind = "visit" | "minute";

export function engagementFeature(path: string): EngagementFeature | null {
  if (path === "/") return "home";
  if (path === "/search") return "search";
  if (path === "/cabins" || path.startsWith("/cabins/")) return "cabins";
  if (path === "/jukebox") return "jukebox";
  if (path === "/news") return "news";
  // Never collect analytics from DMs, alerts, profiles, private settings, admin or safety.
  return null;
}

// A visit starts on the first sample or after 30 minutes without a sample.
export function classifyEngagementSample(last: number, minute: number, kind: EngagementKind) {
  const advanced=minute>last;
  return {advanced,visit:advanced && (last<0 || minute-last>=30),active:advanced && kind==="minute"};
}

export type EngagementOverview = {
  days: { day: string; members: number; returnedYesterday: number | null; visits: number | null; averageActiveMinutes: number | null; averageVisitMinutes: number | null }[];
  features: { feature: EngagementFeature; activeMinutes: number }[];
  minimumCohort: number;
};
