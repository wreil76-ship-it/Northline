export type PiiFlag = "phone" | "sin" | "address";

const PHONE =
  /(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/;
const SIN = /\b\d{3}[-\s]?\d{3}[-\s]?\d{3}\b/;
const ADDRESS =
  /\b\d{1,5}\s+[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.']+){0,3}\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Court|Ct\.?|Crescent|Cres\.?|Terrace|Terr\.?|Parkway|Pkwy\.?)\b/;

export function detectPii(text: string): PiiFlag[] {
  const flags: PiiFlag[] = [];
  if (PHONE.test(text)) flags.push("phone");
  if (SIN.test(text)) flags.push("sin");
  if (ADDRESS.test(text)) flags.push("address");
  return flags;
}

export function piiLabel(flag: PiiFlag): string {
  if (flag === "phone") return "possible phone number";
  if (flag === "sin") return "possible SIN-like number";
  return "possible street address";
}
