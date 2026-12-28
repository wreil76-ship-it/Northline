import { detectPii } from "./pii";
import { publicationSafetyProblem } from "./publication-safety";
import { isProvinceCode } from "./provinces";
import { hitRateLimit } from "./rate-limit";
import {
  type AlertSource, type LocalAlertsResult, type WeatherAlert, type RoadClosure,
  WEATHER_TTL_MS, ROAD_TTL_MS,
} from "./local-alerts-types";

// Fixed public endpoints, never supplied by a member or upstream link.
export const WEATHER_API="https://api.weather.gc.ca/collections/weather-alerts/items?f=json&lang=en&limit=1000&skipGeometry=true";
export const ROAD_API="https://secure.toronto.ca/opendata/cart/road_restrictions/v3?format=json";
const WEATHER_ITEM="https://api.weather.gc.ca/collections/weather-alerts/items/";
const MAX_BYTES=4*1024*1024;
const MAX_WEATHER=1000, MAX_ROADS=4000;
const RETRY_MS=5*60_000;
const supportedStatus=new Set(["issued","continued","changed_to","updated"]);
const inactiveStatus=new Set(["ended","changed_from","cancelled","canceled","expired"]);
const alertTypes=new Set(["warning","watch","advisory","statement"]);
const colours=new Set(["red","orange","yellow"]);
const districts=new Set(["TORONTO","ETOBICOKE","SCARBOROUGH","NORTH YORK","YORK","EAST YORK"]);
type Parsed<T>={items:T[]; partial:boolean};
function record(x:unknown):Record<string,unknown> {
  return x!==null && typeof x==="object" && !Array.isArray(x) ? x as Record<string,unknown> : {};
}
function text(x:unknown,max:number):string|null {
  if(typeof x!=="string" || x.length>max)return null;
  const s=x.normalize("NFC").trim();
  if(!s || /[<>@\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(s) || /https?:|www\./i.test(s) ||
    detectPii(s).length || publicationSafetyProblem(s))return null;
  return s;
}
function iso(x:unknown):number|null {
  if(typeof x!=="string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(x))return null;
  const n=Date.parse(x);return Number.isFinite(n)?n:null;
}
function millis(x:unknown):number|null {
  if(typeof x!=="string" || !/^\d{13}$/.test(x))return null;
  const n=Number(x);return Number.isSafeInteger(n)?n:null;
}
function safeId(x:unknown):string|null {
  return typeof x==="string" && /^[A-Za-z0-9_-]{1,100}$/.test(x)?x:null;
}
function asIso(x:number){return new Date(x).toISOString();}
function weatherOrder(a:WeatherAlert,b:WeatherAlert){
  const rank=(v:WeatherAlert)=> v.colour==="red"?0:v.colour==="orange"?1:v.colour==="yellow"?2:v.type==="warning"?3:v.type==="watch"?4:v.type==="advisory"?5:6;
  return rank(a)-rank(b) || b.issuedAt.localeCompare(a.issuedAt) || a.area.localeCompare(b.area);
}
export function parseWeather(payload:unknown,now:number):Parsed<WeatherAlert> {
  const p=record(payload), rows=p.features;
  if(p.type!=="FeatureCollection" || !Array.isArray(rows) || rows.length>MAX_WEATHER ||
     !Number.isSafeInteger(p.numberMatched) || !Number.isSafeInteger(p.numberReturned) || p.numberReturned!==rows.length || Number(p.numberMatched)<rows.length)throw Error("invalid weather feed");
  // Never describe incomplete or unrecognized provider responses as all-clear.
  let partial=Number(p.numberMatched)!==rows.length;
  const results=new Map<string,WeatherAlert>();
  const ended=new Map<string,number>();
  for(const raw of rows){
    const row=record(raw),q=record(row.properties),status=q.status_en;
    if(typeof status==="string" && inactiveStatus.has(status)){
      // A newer cancellation/end supersedes an earlier active publication.
      // "changed_from" describes the old alert in a change pair; allow a
      // same-timestamp changed_to publication to remain visible.
      const zone=safeId(q.feature_id),area=text(q.feature_name_en,180),type=q.alert_type,title=text(q.alert_name_en,120),issued=iso(q.publication_datetime);
      if(zone&&area&&typeof type==="string"&&title&&issued!==null&&issued<=now+60_000){
        const key=zone+"|"+area+"|"+type+"|"+title;
        const stamp=issued-(status==="changed_from"?1:0);
        ended.set(key,Math.max(ended.get(key)??0,stamp));
      }
      continue;
    }
    if(typeof status!=="string" || !supportedStatus.has(status)){partial=true;continue;}
    const expires=iso(q.expiration_datetime),issued=iso(q.publication_datetime);
    if(expires!==null && expires<=now)continue;
    const id=safeId(row.id),zone=safeId(q.feature_id),province=q.province,area=text(q.feature_name_en,180),title=text(q.alert_name_en,120),type=q.alert_type;
    if(!id||!zone||typeof province!=="string"||!isProvinceCode(province)||!area||!title||typeof type!=="string"||!alertTypes.has(type)||
       issued===null||expires===null||issued>now+60_000||expires<=issued||expires>now+14*24*60*60_000){partial=true;continue;}
    const colour=q.risk_colour_en;
    if(colour!==null && (typeof colour!=="string"||!colours.has(colour))){partial=true;continue;}
    const item:WeatherAlert={id,zoneId:zone,province,area,title,type:type as WeatherAlert["type"],colour:colour as WeatherAlert["colour"],issuedAt:asIso(issued),expiresAt:asIso(expires),
      sourceUrl:WEATHER_ITEM+encodeURIComponent(id)+"?f=html&lang=en"};
    // Repeated publication of the same type and area: show the most recent.
    const key=zone+"|"+area+"|"+type+"|"+title;
    const old=results.get(key);if(!old||old.issuedAt<item.issuedAt)results.set(key,item);
  }
  return {items:[...results.entries()].filter(([key,item])=>(ended.get(key)??0)<Date.parse(item.issuedAt)).map(([,item])=>item).sort(weatherOrder),partial};
}
export function parseRoads(payload:unknown,now:number):Parsed<RoadClosure>{
  const rows=record(payload).Closure;
  if(!Array.isArray(rows)||rows.length>MAX_ROADS)throw Error("invalid road feed");
  let partial=false;const results=new Map<string,RoadClosure>();
  for(const raw of rows){
    const q=record(raw);
    // ONLY planned construction closures, no accidents, hazards, police,
    // fire/medical dispatch, live responders, work details or coordinates.
    if(q.planned!==1||q.expired!==0||q.type!=="ROAD_CLOSED"||q.subType!=="ROAD_CLOSED_CONSTRUCTION")continue;
    const start=millis(q.startTime),end=millis(q.endTime);
    if(end!==null && end<=now || start!==null && start>now+24*60*60_000)continue;
    const id=safeId(typeof q.id==="number"?String(q.id):q.id);
    const road=text(q.road,100);
    const district=typeof q.district==="string" && districts.has(q.district)?q.district:"TORONTO";
    // Whole road name only; reject private house-number patterns and
    // arbitrary free text. Official source has precise planned schedule.
    if(!id||!road||! /^[\p{L}\p{M}\p{N} .’'()-]+$/u.test(road) || /^\d+\s+\p{L}/u.test(road) ||
      start===null||end===null||end<=start){partial=true;continue;}
    results.set(id,{id,road,district,startsAt:asIso(start),expiresAt:asIso(end)});
  }
  return {items:[...results.values()].sort((a,b)=>a.startsAt.localeCompare(b.startsAt)||a.road.localeCompare(b.road)),partial};
}
async function requestJson(url:string):Promise<unknown>{
  const response=await fetch(url,{redirect:"error",credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(12_000),headers:{accept:"application/json"}});
  if(!response.ok||!response.body)throw Error("source unavailable");
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let bytes=0,body="";
  try{
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES){await reader.cancel();throw Error("source too large");}body+=decoder.decode(value,{stream:true});}
    body+=decoder.decode();
  }finally{reader.releaseLock();}
  return JSON.parse(body);
}
function empty<T>(state:AlertSource<T>["state"]):AlertSource<T>{return {items:[],checkedAt:null,state};}
type Entry<T>={value:AlertSource<T>; checked:number; retry:number; pending?:Promise<void>};
function entry<T>():Entry<T>{return {value:empty("unavailable"),checked:0,retry:0};}
const weather=entry<WeatherAlert>(),roads=entry<RoadClosure>();
async function read<T extends {expiresAt:string}>(e:Entry<T>,url:string,source:string,ttl:number,parse:(x:unknown,t:number)=>Parsed<T>,budget:number):Promise<AlertSource<T>>{
  const now=Date.now();
  if(now-e.checked>=ttl && now>=e.retry){
    // Clear old results before refreshing: a feed failure cannot become an
    // assurance that conditions are safe. One in-flight fetch per source.
    e.pending ??= (async()=>{
      e.value=empty("unavailable");
      try{
        if(await hitRateLimit("local-alert-provider:"+source,budget,24*60*60_000))throw Error("budget");
        const parsed=parse(await requestJson(url),Date.now());e.checked=Date.now();
        e.value={items:parsed.items,checkedAt:asIso(e.checked),state:parsed.partial?"partial":"available"};
        e.retry=e.checked+ttl;
      }catch{
        e.checked=0;e.retry=Date.now()+RETRY_MS;
        // Do not log raw alerts, request headers, viewer data or URL input.
        console.warn("[giver-local-alerts] source unavailable:",source);
      }
    })().finally(()=>{e.pending=undefined;});
    await e.pending;
  }else if(e.pending)await e.pending;
  if(!e.checked||Date.now()-e.checked>=ttl)return empty("unavailable");
  return {...e.value,items:e.value.items.filter(item=>Date.parse(item.expiresAt)>Date.now())};
}
export async function getLocalAlerts():Promise<LocalAlertsResult>{
  if(process.env.GIVER_LOCAL_ALERTS_ENABLED!=="1")return {weather:empty("disabled"),roads:empty("disabled")};
  const [w,r]=await Promise.all([
    read(weather,WEATHER_API,"weather",WEATHER_TTL_MS,parseWeather,300),
    read(roads,ROAD_API,"toronto-roads",ROAD_TTL_MS,parseRoads,150),
  ]);
  return {weather:w,roads:r};
}
