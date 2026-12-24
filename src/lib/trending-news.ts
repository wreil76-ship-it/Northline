import { publicationSafetyProblem } from "./publication-safety";

export type NewsRegion = "canada" | "world";
export type NewsArticle = { title: string; source: string; url: string; indexedAt: string };
export type NewsStory = { articles: NewsArticle[]; outletCount: number };
export type NewsResult = { stories: NewsStory[]; updatedAt: string | null; stale: boolean; unavailable: boolean };

const OUTLETS = {
  canada: {"cbc.ca":"CBC News","ctvnews.ca":"CTV News","globalnews.ca":"Global News","thestar.com":"Toronto Star","theglobeandmail.com":"The Globe and Mail","citynews.ca":"CityNews","nationalpost.com":"National Post"},
  world: {"reuters.com":"Reuters","apnews.com":"Associated Press","bbc.com":"BBC News","bbc.co.uk":"BBC News","france24.com":"France 24","dw.com":"DW","aljazeera.com":"Al Jazeera"},
} as const;
const MAX_AGE = 48 * 60 * 60_000;
const FRESH = 15 * 60_000;
const RETRY = 2 * 60_000;
const MAX_STALE = 2 * 60 * 60_000;
const STOP = new Set("about after again against almost among around before being between canada canadian could first from have into more most news only other over says said some than that their them then there these they this through today under until very what when where which while will with world would your".split(" "));

function record(value: unknown): Record<string,unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
}
function parseIndexed(value: unknown, now: number): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
  if (!m) return null;
  const iso = m[1]+"-"+m[2]+"-"+m[3]+"T"+m[4]+":"+m[5]+":"+m[6]+".000Z";
  const time = Date.parse(iso);
  if (!Number.isFinite(time) || time > now+300_000 || time < now-MAX_AGE || new Date(time).toISOString() !== iso) return null;
  return iso;
}
function publisherUrl(raw: unknown, region: NewsRegion): {url:string; source:string} | null {
  if (typeof raw !== "string" || raw.length > 1800) return null;
  try {
    const url = new URL(raw);
    const hostname = url.hostname.toLowerCase().replace(/^www\./,"");
    const outlets: Readonly<Record<string,string>> = OUTLETS[region];
    if (url.protocol !== "https:" || url.username || url.password || url.port || !Object.hasOwn(outlets,hostname)) return null;
    if (url.pathname.length < 10 || /(?:^|\/)(?:redirect|out|login|signin|signup|account|search|auth|oauth)(?:\/|$)/i.test(url.pathname)) return null;
    // No redirector, query parameters, fragments, publisher images, or tracking pixels.
    url.search = ""; url.hash = "";
    return {url:url.toString(),source:outlets[hostname]};
  } catch { return null; }
}
export function parseNewsArticles(payload: unknown, region: NewsRegion, now = Date.now()): NewsArticle[] {
  const rows = record(payload).articles;
  if (!Array.isArray(rows)) throw new Error("Invalid news feed");
  const seen = new Set<string>(); const result: NewsArticle[] = [];
  for (const item of rows.slice(0,150)) {
    const row = record(item), link = publisherUrl(row.url,region), indexedAt = parseIndexed(row.seendate, now);
    if(!link || !indexedAt || typeof row.title !== "string" || row.title.length > 220) continue;
    const title = row.title.normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim();
    if(title.length < 8 || /[<>]|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(title) || publicationSafetyProblem(title)) continue;
    if(seen.has(link.url)) continue; seen.add(link.url);
    result.push({title,...link,indexedAt});
  }
  return result.sort((a,b)=>b.indexedAt.localeCompare(a.indexedAt));
}
function tokens(title: string) {
  return new Set((title.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(w=>!STOP.has(w)));
}
function related(a: NewsArticle,b: NewsArticle) {
  const aa=tokens(a.title),bb=tokens(b.title),shared=[...aa].filter(x=>bb.has(x)).length;
  return shared>=3 && shared / (aa.size+bb.size-shared)>=0.55;
}
/** Approximate coverage groups, NOT independent fact checking or global popularity.
 * Group only highly similar titles, count each publisher once, rank multi-outlet
 * coverage before individual recent articles. Every title links to its own publisher.
 */
export function groupNews(articles: NewsArticle[], muted: string[] = [], now = Date.now()): NewsStory[] {
  const phrases=muted.map(s=>s.toLowerCase().trim()).filter(Boolean);
  const groups: NewsStory[] = [];
  for (const article of articles) {
    if (Date.parse(article.indexedAt)<now-MAX_AGE || phrases.some(p=>article.title.toLowerCase().includes(p))) continue;
    const existing=groups.find(group=>related(group.articles[0],article));
    if (existing) {
      if(!existing.articles.some(a=>a.source===article.source)) {existing.articles.push(article);existing.outletCount++;}
    } else groups.push({articles:[article],outletCount:1});
  }
  return groups.sort((a,b)=>b.outletCount-a.outletCount||b.articles[0].indexedAt.localeCompare(a.articles[0].indexedAt))
    .slice(0,15).map(group=>({...group,articles:group.articles.slice(0,4)}));
}
async function fetchArticles(region: NewsRegion): Promise<NewsArticle[]> {
  // The client never controls the destination or supplies the upstream query.
  const query = "(" + Object.keys(OUTLETS[region]).map(domain=>"domain:"+domain).join(" OR ") + ") sourcelang:english";
  const url = new URL("https://api.gdeltproject.org/api/v2/doc/doc");
  url.search = new URLSearchParams({query,mode:"artlist",format:"json",maxrecords:"120",timespan:"2d",sort:"datedesc"}).toString();
  const response = await fetch(url,{redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(8000),headers:{accept:"application/json"}});
  if(!response.ok || !response.body) throw new Error("News feed unavailable");
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let bytes=0, text="";
  try {
    while(true) {
      const {done,value}=await reader.read(); if(done)break;
      bytes+=value.byteLength; if(bytes>768_000){await reader.cancel();throw new Error("News feed too large");}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
  } finally { reader.releaseLock(); }
  return parseNewsArticles(JSON.parse(text),region);
}

type Cached = { articles:NewsArticle[]; updatedAt:number; retryAt:number; failed:boolean; pending?:Promise<void> };
const cache: Record<NewsRegion,Cached> = {
  canada:{articles:[],updatedAt:0,retryAt:0,failed:false}, world:{articles:[],updatedAt:0,retryAt:0,failed:false},
};
export async function getNews(region:NewsRegion,muted:string[]):Promise<NewsResult> {
  // Opt-in deployment switch: no external requests until provider is enabled.
  if(process.env.GIVER_TRENDING_NEWS_ENABLED!=="1")return {stories:[],updatedAt:null,stale:false,unavailable:true};
  const entry=cache[region], now=Date.now();
  if(now>=entry.retryAt && (!entry.updatedAt || now-entry.updatedAt>=FRESH)) {
    entry.pending ??= fetchArticles(region).then(articles=>{
      entry.articles=articles;entry.updatedAt=Date.now();entry.retryAt=entry.updatedAt+FRESH;entry.failed=false;
    }).catch(()=>{
      entry.failed=true;entry.retryAt=Date.now()+RETRY;
    }).finally(()=>{entry.pending=undefined});
    await entry.pending;
  }
  if(!entry.updatedAt || Date.now()-entry.updatedAt>MAX_STALE)return {stories:[],updatedAt:null,stale:false,unavailable:true};
  return {stories:groupNews(entry.articles,muted),updatedAt:new Date(entry.updatedAt).toISOString(),stale:entry.failed,unavailable:false};
}
