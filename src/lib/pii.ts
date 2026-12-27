export type PiiFlag = "phone" | "sin" | "address";

const PHONE =
  /(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/;
const SIN = /\b\d{3}[-\s]?\d{3}[-\s]?\d{3}\b/;
const ADDRESS =
  /\b\d{1,5}\s+[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.']+){0,3}\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Court|Ct\.?|Crescent|Cres\.?|Terrace|Terr\.?|Parkway|Pkwy\.?)\b/;

// Substack's public article share URLs contain a numeric post identifier.
// Exempt only the nine digits in that exact HTTPS host/path, never all
// URLs or their query/fragment values. All phone/address checks still use
// the original text, and standalone SIN-like numbers are still flagged.
const SUBSTACK_ARTICLE_ID =
  /(^|[\s(<\["'])https:\/\/substack\.com\/home\/post\/p-\d{9}(?=$|[\s)\]}>?#]|[.,!;:'"](?=$|[\s)\]}>]))/g;

function sinScanText(text: string): string {
  return text.replace(SUBSTACK_ARTICLE_ID, (match) => match.slice(0, -9) + "article");
}

export function hasSubstackArticleId(text: string): boolean {
  return sinScanText(text) !== text;
}

export function detectPii(text: string): PiiFlag[] {
  const flags: PiiFlag[] = [];
  if (PHONE.test(text)) flags.push("phone");
  if (SIN.test(sinScanText(text))) flags.push("sin");
  if (ADDRESS.test(text)) flags.push("address");
  return flags;
}

export function piiLabel(flag: PiiFlag): string {
  if (flag === "phone") return "possible phone number";
  if (flag === "sin") return "possible SIN-like number";
  return "possible street address";
}
