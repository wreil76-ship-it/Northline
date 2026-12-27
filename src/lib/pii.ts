export type PiiFlag = "phone" | "sin" | "address";

const PHONE =
  /(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}\b/;
const SIN = /\b\d{3}[-\s]?\d{3}[-\s]?\d{3}\b/;
const ADDRESS =
  /\b\d{1,5}\s+[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.']+){0,3}\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Court|Ct\.?|Crescent|Cres\.?|Terrace|Terr\.?|Parkway|Pkwy\.?)\b/;

// Substack's public article share URLs contain a numeric post identifier.
// Exempt only the nine digits in that exact HTTPS host/path, never all
// URLs or their query/fragment values. This Substack exception does not
// affect phone/address checks, and standalone SIN-like numbers are still flagged.
const SUBSTACK_ARTICLE_ID =
  /(^|[\s(<\["'])https:\/\/substack\.com\/home\/post\/p-\d{9}(?=$|[\s)\]}>?#]|[.,!;:'"](?=$|[\s)\]}>]))/g;

function sinScanText(text: string): string {
  return text.replace(SUBSTACK_ARTICLE_ID, (match) => match.slice(0, -9) + "article");
}

export function hasSubstackArticleId(text: string): boolean {
  return sinScanText(text) !== text;
}

// These are the exact canonical public content-ID fields emitted by the
// social-video parser. Do not exempt a whole URL, generic numeric path/query,
// creator account ID, arbitrary handle, embedded URL, or tracking parameter.
// Noncanonical variants are deliberately left alone by this heuristic.
const PUBLIC_VIDEO_CONTENT_ID =
  /(?<![\p{L}\p{N}\p{M}_@./:+%=-])(?:https:\/\/www\.facebook\.com\/reel\/([0-9]{1,24})\/|https:\/\/www\.facebook\.com\/video\.php\?v=([0-9]{1,24})|https:\/\/www\.facebook\.com\/story\.php\?story_fbid=([0-9]{1,24})&id=[0-9]{1,24}|https:\/\/www\.tiktok\.com\/@[A-Za-z0-9._]{1,24}\/video\/([0-9]{1,24}))(?=$|[\s<>"'“”‘’\])}…]|[.,!?;:](?=$|[\s\])}>"'…]))/gu;

function contentIdScanText(text:string):string {
  return text.replace(PUBLIC_VIDEO_CONTENT_ID,(url,reel,video,story,tiktok)=>{
    if(reel)return url.slice(0,-reel.length-1)+"content/";
    if(video)return url.slice(0,-video.length)+"content";
    if(story)return url.replace("story_fbid="+story,"story_fbid=content");
    if(tiktok)return url.slice(0,-tiktok.length)+"content";
    return url;
  });
}
function scanPii(text:string,exemptContentIds:boolean):PiiFlag[] {
  const numeric=exemptContentIds?contentIdScanText(text):text;
  const flags: PiiFlag[] = [];
  if (PHONE.test(numeric)) flags.push("phone");
  if (SIN.test(sinScanText(numeric))) flags.push("sin");
  if (ADDRESS.test(text)) flags.push("address");
  return flags;
}

export function detectPii(text:string):PiiFlag[] { return scanPii(text,true); }

// Existing database flags and moderator evidence are not rewritten. For
// ordinary display only, suppress a saved phone/SIN flag when the *stored*
// body reproduces the old positive and the new content-ID scan alone removes
// it. Keep real/unknown/otherwise-unexplained saved flags unchanged.
export function effectivePublicPiiFlags(flags:string[]|null,storedBody:string):string[] {
  if(!flags?.length)return [];
  const before=scanPii(storedBody,false),after=detectPii(storedBody);
  return flags.filter(flag=>!(flag==="phone"||flag==="sin")||!before.includes(flag)||after.includes(flag));
}

export function piiLabel(flag: PiiFlag): string {
  if (flag === "phone") return "possible phone number";
  if (flag === "sin") return "possible SIN-like number";
  return "possible street address";
}
