import { cleanText } from "./text";
import { provinceName as canadianRegionName, isProvinceCode } from "./provinces";

const LOCATION_RE = /^[\p{L}\p{N}][\p{L}\p{N} .,'’-]{0,39}$/u;

export function cleanLocation(value: unknown): string {
  return cleanText(value, 40);
}

export function isValidLocation(value: string): boolean {
  return LOCATION_RE.test(value);
}

export function locationLabel(value: string | null | undefined): string {
  if (!value) return "";
  if (isProvinceCode(value)) return canadianRegionName(value);
  return value;
}
