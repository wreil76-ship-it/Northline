import { PROVINCES } from "./provinces";

// PostgreSQL and PGlite both accept these expressions. Match only whole country
// and province/territory names, or a final comma-delimited region.
const regions = PROVINCES.filter(({ code }) => code !== "ALL");
const aliases = [
  "Canada", "Ontario", "Québec", "Quebec City", "Newfoundland", "Newfoundland & Labrador",
  "NWT", "Yukon Territory", "Nouveau-Brunswick", "Nouvelle-Écosse", "Île-du-Prince-Édouard",
  "Territoires du Nord-Ouest", "Terre-Neuve-et-Labrador", "Colombie-Britannique",
];
const choices = [...new Set([...regions.flatMap(({ code, name }) => [code, name]), ...aliases])];
const escaped = choices.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
export const CANADIAN_LOCATION_PATTERN = `(^|,[[:space:]]*)(${escaped.join("|")})[[:space:]]*$`;

const canadianLocation = new RegExp(`(^|,\\s*)(${escaped.join("|")})\\s*$`, "i");
export function matchesCanadianLocation(value: string | null): boolean {
  return Boolean(value && canadianLocation.test(value));
}
