/** Narrow, deterministic pre-publication screen for direct threats.
 * This is not a sentiment, political-opinion or general profanity filter and
 * cannot reliably recognize all abusive material or all languages. Uncertain
 * cases remain reportable for human review; a rejection never sanctions an account.
 */
export type PublicationSafety = "direct-threat" | "sexual-exploitation-solicitation";

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
}

// Only first-person, direct declarations to a person. Do not look for a
// generic violent word or quoted news/report. Matching the beginning of a
// sentence avoids most neutral discussion and quoted reporting.
const DIRECT_THREAT = /(?:^|[.!?]\s+)(?:@[a-z0-9._]{3,20}\s*[:,]?\s+)?(?:i\s+(?:will|am\s+going\s+to)|i'm\s+going\s+to|i'll)\s+(?:kill|shoot|stab|murder)\s+(?:you\b|@[a-z0-9._]{3,20}\b)(?=$|[\s.!?,;:])/u;

// A high-confidence request for exploitative sexual content involving a child.
// Do not block prevention, survivor discussion, education, or quotation merely
// because a sensitive term occurs somewhere in the post.
const EXPLOITATION_REQUEST = /(?:^|[.!?]\s+)(?:please\s+)?(?:send|show|give)\s+me\s+(?:nude|explicit|sexual)\s+(?:photos?|pictures?|videos?|images?)\s+of\s+(?:a\s+)?(?:minor|child|children)\b/u;

export function publicationSafetyProblem(text: string): PublicationSafety | null {
  const normalized = normalize(text);
  if (DIRECT_THREAT.test(normalized)) return "direct-threat";
  if (EXPLOITATION_REQUEST.test(normalized)) return "sexual-exploitation-solicitation";
  return null;
}
