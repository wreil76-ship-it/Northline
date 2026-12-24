import { publicationSafetyProblem } from "./publication-safety";

export type NewsRegion = "canada" | "world";
export type NewsArticle = { title: string; source: string; url: string; publishedAt: string };
export type NewsStory = { articles: NewsArticle[]; outletCount: number };
export type NewsResult = { stories: NewsStory[]; updatedAt: string | null; stale: boolean; unavailable: boolean };

const OUTLETS = {
  canada: {"cbc.ca":"CBC News","ctvnews.ca":"CTV News","globalnews.ca":"Global News","thestar.com":"Toronto Star","theglobeandmail.com":"The Globe and Mail","citynews.ca":"CityNews","nationalpost.com":"National Post"},
  world: {"reuters.com":"Reuters","apnews.com":"Associated Press","bbc.com":"BBC News","bbc.co.uk":"BBC News","france24.com":"France 24","dw.com":"DW","aljazeera.com":"Al Jazeera"},
} as const;
const MAX_AGE = 48 * 60 * 60_000;
const FRESH = 30 * 60_000;
const MAX_REQUESTS_PER_UTC_DAY = 200;
const PAGE_SIZE = 20;
const PAGES_PER_REFRESH = 2;
const STOP = new Set("about after again against almost among around before being between canada canadian could first from have into more most news only other over says said some than that their them then there these they this through today under until very what when where which while will with world would your".split(" "));

function record(value: unknown): Record<string,unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
}
function parsePublished(value: unknown, now: number): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) \+0000$/.exec(value);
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
  const root = record(payload), rows = root.news;
  if (root.status !== "ok" || !Array.isArray(rows)) throw new Error("Invalid news feed");
  const seen = new Set<string>(); const result: NewsArticle[] = [];
  for (const item of rows.slice(0,PAGE_SIZE)) {
    const row = record(item), link = publisherUrl(row.url,region), publishedAt = parsePublished(row.published, now);
    if(!link || !publishedAt || row.language !== "en" || typeof row.title !== "string" || row.title.length > 220) continue;
    const title = row.title.normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim();
    if(title.length < 8 || /[<>]|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(title) || publicationSafetyProblem(title)) continue;
    if(seen.has(link.url)) continue; seen.add(link.url);
    result.push({title,...link,publishedAt});
  }
  return result.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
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
    if (Date.parse(article.publishedAt)<now-MAX_AGE || phrases.some(p=>article.title.toLowerCase().includes(p))) continue;
    const existing=groups.find(group=>related(group.articles[0],article));
    if (existing) {
      if(!existing.articles.some(a=>a.source===article.source)) {existing.articles.push(article);existing.outletCount++;}
    } else groups.push({articles:[article],outletCount:1});
  }
  return groups.sort((a,b)=>b.outletCount-a.outletCount||b.articles[0].publishedAt.localeCompare(a.articles[0].publishedAt))
    .slice(0,15).map(group=>({...group,articles:group.articles.slice(0,4)}));
}
// Process-local budget and single-flight cache; the free provider hard quota
// independently caps all instances. No paid account, background jobs or retry loops.
let quotaDay = "", quotaCount = 0, providerRetryAt = 0;
function reserveRequest(now: number) {
  const day = new Date(now).toISOString().slice(0,10);
  if(day !== quotaDay) { quotaDay = day; quotaCount = 0; }
  if(now < providerRetryAt || quotaCount >= MAX_REQUESTS_PER_UTC_DAY) throw new Error("News quota unavailable");
  quotaCount++;
}
function noteRateLimit(response: Response, now: number) {
  const retry = response.headers.get("retry-after") ?? "";
  const date = /^\d+$/.test(retry) ? now+Number(retry)*1000 : Date.parse(retry);
  // Missing/invalid Retry-After: wait until next UTC day, not aggressive retries.
  const midnight = Date.parse(new Date(now).toISOString().slice(0,10)+"T00:00:00Z")+86400000;
  providerRetryAt = Math.max(providerRetryAt,now+FRESH,Number.isFinite(date)?date:midnight);
}
async function fetchPage(region: NewsRegion, page: number, key: string): Promise<NewsArticle[]> {
  // Only fixed regional queries; no user input, cookies, or account identifiers.
  const url = new URL("https://api.currentsapi.services/v1/latest-news");
  url.search = new URLSearchParams({language:"en",type:"1",page_size:String(PAGE_SIZE),page_number:String(page)}).toString();
  if(region==="canada")url.searchParams.set("country","CA");
  reserveRequest(Date.now());
  const response = await fetch(url,{redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(8000),
    headers:{accept:"application/json",authorization:"Bearer "+key}});
  if(response.status===429)noteRateLimit(response,Date.now());
  if(!response.ok || !response.body)throw new Error("News feed unavailable");
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let bytes=0, text="";
  try {
    while(true) {
      const {done,value}=await reader.read(); if(done)break;
      bytes+=value.byteLength; if(bytes>256_000){await reader.cancel();throw new Error("News feed too large");}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
  } finally { reader.releaseLock(); }
  return parseNewsArticles(JSON.parse(text),region);
}
async function fetchArticles(region:NewsRegion,key:string):Promise<NewsArticle[]> {
  const seen=new Set<string>(), articles:NewsArticle[]=[];
  for(let page=1;page<=PAGES_PER_REFRESH;page++) {
    for(const article of await fetchPage(region,page,key)) {
      if(!seen.has(article.url)) { seen.add(article.url);articles.push(article); }
    }
  }
  return articles.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
}
type Cached = { articles:NewsArticle[]; updatedAt:number; retryAt:number; pending?:Promise<void>; expiration?:ReturnType<typeof setTimeout> };
const cache: Record<NewsRegion,Cached> = {
  canada:{articles:[],updatedAt:0,retryAt:0}, world:{articles:[],updatedAt:0,retryAt:0},
};
const unavailable = ():NewsResult => ({stories:[],updatedAt:null,stale:false,unavailable:true});
function clear(entry:Cached) { entry.articles=[];entry.updatedAt=0;if(entry.expiration)clearTimeout(entry.expiration);entry.expiration=undefined; }
export async function getNews(region:NewsRegion,muted:string[]):Promise<NewsResult> {
  const key=process.env.CURRENTS_NEWS_API_KEY?.trim();
  if(process.env.GIVER_TRENDING_NEWS_ENABLED!=="1" || !key) return unavailable();
  const entry=cache[region], now=Date.now();
  if(entry.updatedAt && now-entry.updatedAt>=FRESH)clear(entry);
  if(!entry.updatedAt && now>=entry.retryAt && now>=providerRetryAt) {
    entry.pending ??= fetchArticles(region,key).then(articles=>{
      entry.articles=articles;entry.updatedAt=Date.now();entry.retryAt=entry.updatedAt+FRESH;
      entry.expiration=setTimeout(()=>clear(entry),FRESH);entry.expiration.unref();
    }).catch(()=>{
      clear(entry);entry.retryAt=Math.max(Date.now()+FRESH,providerRetryAt);
    }).finally(()=>{entry.pending=undefined});
    await entry.pending;
  }
  if(!entry.updatedAt || Date.now()-entry.updatedAt>=FRESH)return unavailable();
  return {stories:groupNews(entry.articles,muted),updatedAt:new Date(entry.updatedAt).toISOString(),stale:false,unavailable:false};
}
