import { publicationSafetyProblem } from "./publication-safety";
import { hitRateLimit } from "./rate-limit";

export type NewsRegion = "canada" | "world";
export type NewsArticle = { title: string; source: string; url: string; publishedAt: string };
export type NewsStory = { articles: NewsArticle[]; outletCount: number };
export type NewsResult = { stories: NewsStory[]; updatedAt: string | null; stale: boolean; unavailable: boolean; refreshing?: boolean };

const OUTLETS = {
  canada: {"cbc.ca":"CBC News","ctvnews.ca":"CTV News","globalnews.ca":"Global News","thestar.com":"Toronto Star","theglobeandmail.com":"The Globe and Mail","citynews.ca":"CityNews","nationalpost.com":"National Post","cp24.com":"CP24","tsn.ca":"TSN"},
  world: {"reuters.com":"Reuters","apnews.com":"Associated Press","bbc.com":"BBC News","bbc.co.uk":"BBC News","france24.com":"France 24","dw.com":"DW","aljazeera.com":"Al Jazeera","theguardian.com":"The Guardian","abc.net.au":"ABC Australia","thehindu.com":"The Hindu","canberratimes.com.au":"The Canberra Times"},
} as const;
const MAX_AGE = 24 * 60 * 60_000;
const FRESH = 15 * 60_000;
const FAILURE_RETRY = 5 * 60_000;
const SHORT_WAIT = 3_000;
const REFRESH_DEADLINE = 45_000;
// A rolling database budget survives trial-machine restarts; provider hard cap is 5,000/day.
const MAX_REQUESTS_PER_UTC_DAY = 2500;
const PAGE_SIZE = 10;
const PAGES_PER_REFRESH = 4;
const WORLD_FALLBACK_PAGES = 2;
const DETAILS_PER_REFRESH = 8;
const STOP = new Set("about after again against almost among around before being between canada canadian could first from have into more most news only other over says said some than that their them then there these they this through today under until very what when where which while will with world would your".split(" "));

function record(value: unknown): Record<string,unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
}
function parsePublished(value: unknown, now: number): string | null {
  if (typeof value !== "string") return null;
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return null;
  const iso=value;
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
// Resolve only names we recognize; details must also contain an allowlisted HTTPS publisher link.
const PUBLISHER_ALIASES:Readonly<Record<string,string>> = {"cbc":"CBC News","cbc.ca":"CBC News","ctv":"CTV News","ctvnews":"CTV News","cbc news":"CBC News","the canadian press":"The Canadian Press","associated press news":"Associated Press","ap":"Associated Press","bbc":"BBC News","bbc news":"BBC News","abc news (australia)":"ABC Australia","guardian":"The Guardian"};
function canonicalPublisher(name:unknown,region:NewsRegion):string|null {
  if(typeof name!=="string")return null;
  const lower=name.trim().toLowerCase(), outlets=Object.values(OUTLETS[region]) as string[];
  return outlets.find(outlet=>outlet.toLowerCase()===lower)??(outlets.includes(PUBLISHER_ALIASES[lower])?PUBLISHER_ALIASES[lower]:null);
}
function safeTitle(raw:unknown):string|null {
  if(typeof raw!=="string" || raw.length>220)return null;
  const title=raw.normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim();
  return title.length<8 || /[<>]|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(title) || publicationSafetyProblem(title)?null:title;
}
type Listing={uuid:string;source:string;title:string;publishedAt:string};
function validUUID(id:unknown):id is string {
  return typeof id==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}
export function parseNewsListings(payload:unknown,region:NewsRegion,now=Date.now()):Listing[] {
  const rows=record(payload).data;
  if(!Array.isArray(rows))throw new NewsProviderError("news","invalid_list");
  const result:Listing[]=[];
  for(const item of rows.slice(0,PAGE_SIZE)){
    const row=record(item),source=canonicalPublisher(row.publisher,region),publishedAt=parsePublished(row.published_at,now),title=safeTitle(row.title);
    if(!validUUID(row.uuid)||!source||!publishedAt||!title)continue;
    result.push({uuid:row.uuid,source,title,publishedAt});
  }
  return result;
}
export function parseNewsDetail(payload:unknown,listing:Listing,region:NewsRegion,now=Date.now()):NewsArticle|null {
  const row=record(record(payload).data),link=publisherUrl(row.original_url,region),publishedAt=parsePublished(row.published_at,now),title=safeTitle(row.title);
  if(row.uuid!==listing.uuid || !link || link.source!==listing.source || canonicalPublisher(row.publisher,region)!==listing.source || !publishedAt || !title)return null;
  return {title,...link,publishedAt};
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
  return groups.sort((a,b)=>b.articles[0].publishedAt.localeCompare(a.articles[0].publishedAt)||b.outletCount-a.outletCount)
    .slice(0,15).map(group=>({...group,articles:group.articles.slice(0,4)}));
}
// Per-process request budget and strict serial provider calls. The provider also enforces its own limits.
let quotaDay="",quotaCount=0,providerRetryAt=0,nextRequestAt=0;
let requestLane:Promise<unknown>=Promise.resolve();
// Log only bounded diagnostic fields, never upstream bodies, headers, keys or account data.
type FailureReason="http"|"timeout"|"network"|"invalid_json"|"body_limit"|"invalid_list"|"invalid_details"|"quota";
class NewsProviderError extends Error {
  constructor(readonly stage:"news"|"details"|"refresh",readonly reason:FailureReason,readonly status?:number) { super("News provider unavailable"); }
}
function reportFailure(region:NewsRegion,err:unknown) {
  const failure=err instanceof NewsProviderError?{stage:err.stage,reason:err.reason,status:err.status}:{stage:"refresh",reason:"network"};
  console.warn("[giver-news]",JSON.stringify({region,...failure}));
}
function reserveRequest(now:number){
  const day=new Date(now).toISOString().slice(0,10);
  if(day!==quotaDay){quotaDay=day;quotaCount=0;}
  if(now<providerRetryAt||quotaCount>=MAX_REQUESTS_PER_UTC_DAY)throw new NewsProviderError("refresh","quota");
  quotaCount++;
}
function noteRateLimit(response:Response,now:number){
  const retry=response.headers.get("retry-after")??"";
  const date=/^\d+$/.test(retry)?now+Number(retry)*1000:Date.parse(retry);
  const midnight=Date.parse(new Date(now).toISOString().slice(0,10)+"T00:00:00Z")+86400000;
  providerRetryAt=Math.max(providerRetryAt,now+FRESH,Number.isFinite(date)?date:midnight);
}
async function requestJson(path:"news"|"details",params:URLSearchParams,key:string,deadline:number):Promise<unknown>{
  const run=requestLane.then(async()=>{
    if(Date.now()<providerRetryAt)throw new NewsProviderError(path,"quota");
    const wait=nextRequestAt-Date.now();
    if(Date.now()+Math.max(0,wait)>=deadline)throw new NewsProviderError(path,"timeout");
    if(wait>0)await new Promise<void>(resolve=>setTimeout(resolve,wait));
    if(Date.now()>=deadline)throw new NewsProviderError(path,"timeout");
    reserveRequest(Date.now());
    if(await hitRateLimit("news-provider:shared-budget",MAX_REQUESTS_PER_UTC_DAY,24*60*60_000))throw new NewsProviderError(path,"quota");
    if(Date.now()>=deadline)throw new NewsProviderError(path,"timeout");
    nextRequestAt=Date.now()+1100;
    const url=new URL("https://api.freenewsapi.io/v1/"+path);url.search=params.toString();
    let response:Response;
    try {response=await fetch(url,{redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(Math.min(8000,Math.max(1,deadline-Date.now()))),headers:{accept:"application/json","x-api-key":key}});}
    catch(err){throw new NewsProviderError(path,err instanceof Error && (err.name==="TimeoutError"||err.name==="AbortError")?"timeout":"network");}
    if(response.status===429)noteRateLimit(response,Date.now());
    if(!response.ok||!response.body)throw new NewsProviderError(path,"http",response.status);
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let bytes=0,text="";
    try{
      while(true){const{done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>256_000){await reader.cancel();throw new NewsProviderError(path,"body_limit",response.status);}text+=decoder.decode(value,{stream:true});}
      text+=decoder.decode();
    }finally{reader.releaseLock();}
    try {return JSON.parse(text);} catch {throw new NewsProviderError(path,"invalid_json",response.status);}
  });
  requestLane=run.then(()=>undefined,()=>undefined);
  return run;
}
async function fetchArticles(region:NewsRegion,key:string):Promise<NewsArticle[]>{
  const deadline=Date.now()+REFRESH_DEADLINE;
  const seen=new Set<string>(),listings:Listing[]=[];
  async function scan(broad:boolean,pages:number){
  for(let page=0;page<pages;page++){
    const params=new URLSearchParams({language:"en"});
    if(region==="canada")params.set("country","CA");else if(!broad)params.set("topic","world");
    params.set("order_by","recent");params.set("offset",String(page*PAGE_SIZE));
    try {
      const payload=await requestJson("news",params,key,deadline);
      const rows=parseNewsListings(payload,region);
      for(const row of rows)if(!seen.has(row.uuid)){seen.add(row.uuid);listings.push(row);}
      const metadata=record(record(payload).meta);
      if(listings.length>=DETAILS_PER_REFRESH || metadata.has_more===false || (Array.isArray(record(payload).data) && (record(payload).data as unknown[]).length===0))break;
    }catch(err){
      if((page===0 && !broad) || (listings.length===0 && !broad) || providerRetryAt>Date.now())throw err;
      reportFailure(region,err);break;
    }
  }}
  await scan(false,PAGES_PER_REFRESH);
  // If the narrow international topic is sparse, allowlisted international outlets from the latest English coverage fill gaps.
  if(region==="world"&&listings.length<4)await scan(true,WORLD_FALLBACK_PAGES);
  // Give each outlet one place first, then fill remaining from newest listings.
  const selected:Listing[]=[],outlets=new Set<string>();
  for(const row of listings){if(!outlets.has(row.source)){outlets.add(row.source);selected.push(row);}}
  for(const row of listings)if(!selected.includes(row))selected.push(row);
  const results:NewsArticle[]=[],links=new Set<string>();let detailFailures=0;
  for(const row of selected.slice(0,DETAILS_PER_REFRESH)){
    // The provider's list omits original links. Fetch detail only for eligible list rows.
    // Never retain body, images, descriptions or author fields, even temporarily in cache.
    try {
      const detail=parseNewsDetail(await requestJson("details",new URLSearchParams({uuid:row.uuid}),key,deadline),row,region);
      if(detail&&!links.has(detail.url)){links.add(detail.url);results.push(detail);}
    }catch(err){detailFailures++;reportFailure(region,err);if(providerRetryAt>Date.now())break;}
    if(detailFailures>=2)break;
  }
  if(!results.length && detailFailures>0)throw new NewsProviderError("details","invalid_details");
  return results.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
}
type Cached = { articles:NewsArticle[]; updatedAt:number; retryAt:number; pending?:Promise<void>; expiration?:ReturnType<typeof setTimeout> };
const cache: Record<NewsRegion,Cached> = {
  canada:{articles:[],updatedAt:0,retryAt:0}, world:{articles:[],updatedAt:0,retryAt:0},
};
const unavailable = ():NewsResult => ({stories:[],updatedAt:null,stale:false,unavailable:true});
function clear(entry:Cached) { entry.articles=[];entry.updatedAt=0;if(entry.expiration)clearTimeout(entry.expiration);entry.expiration=undefined; }
// Keep the last verified, public-source snapshot for at most 24 hours, not
// entire provider responses. Each individual headline still passes MAX_AGE
// and the viewer's current muted phrases on every response.
function keepSnapshot(entry:Cached,articles:NewsArticle[]) {
  clear(entry);
  entry.articles=articles;
  entry.updatedAt=Date.now();
  entry.expiration=setTimeout(()=>clear(entry),MAX_AGE);
  entry.expiration.unref();
}
async function waitBriefly(pending:Promise<void>){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try { await Promise.race([pending,new Promise<void>(resolve=>{timer=setTimeout(resolve,SHORT_WAIT);})]); }
  finally {if(timer)clearTimeout(timer);}
}
export async function getNews(region:NewsRegion,muted:string[],responsive=false):Promise<NewsResult> {
  const key=process.env.FREE_NEWS_API_KEY?.trim();
  if(process.env.GIVER_TRENDING_NEWS_ENABLED!=="1" || !key) return unavailable();
  const entry=cache[region], now=Date.now();
  if(entry.updatedAt&&now-entry.updatedAt>=MAX_AGE)clear(entry);
  if(now>=entry.retryAt&&now>=providerRetryAt&&!entry.pending) {
    entry.pending=fetchArticles(region,key).then(articles=>{
      // No results need not erase the last usable snapshot. Never extend its
      // original timestamp. Empty cold success remains a real empty result.
      if(articles.length||!entry.updatedAt)keepSnapshot(entry,articles);
      entry.retryAt=Date.now()+(articles.length?FRESH:FAILURE_RETRY);
    }).catch(err=>{
      reportFailure(region,err);if(!entry.articles.length)clear(entry);entry.retryAt=Math.max(Date.now()+FAILURE_RETRY,providerRetryAt);
    }).finally(()=>{entry.pending=undefined});
  }
  // Existing native clients do not understand progress responses, so their
  // original cold-load contract remains. The updated web client opts in.
  if(entry.pending){
    if(!responsive)await entry.pending;
    else if(!entry.updatedAt)await waitBriefly(entry.pending);
  }
  const at=Date.now();
  if(entry.updatedAt&&at-entry.updatedAt>=MAX_AGE)clear(entry);
  const current=entry.articles.filter(article=>Date.parse(article.publishedAt)>=at-MAX_AGE);
  if(entry.updatedAt&&(entry.articles.length===0||current.length)){
    return {stories:groupNews(current,muted,at),updatedAt:new Date(entry.updatedAt).toISOString(),stale:at-entry.updatedAt>=FRESH,unavailable:false,...(responsive&&entry.pending?{refreshing:true}:{})};
  }
  if(responsive&&entry.pending)return {stories:[],updatedAt:null,stale:false,unavailable:false,refreshing:true};
  return unavailable();
}
