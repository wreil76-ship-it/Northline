"use client";
import Link from "next/link";
import {useEffect,useMemo,useRef,useState} from "react";
import {useMe} from "@/components/AppFrame";
import {api} from "@/lib/client";
import {PROVINCES,provinceName} from "@/lib/provinces";
import zones from "@/lib/local-alert-zones.json";
import {type LocalAlertsResult,type WeatherAlert,WEATHER_SOURCE,ROAD_SOURCE,ROAD_LICENCE,WEATHER_LICENCE,WEATHER_TTL_MS,ROAD_TTL_MS} from "@/lib/local-alerts-types";

function normalized(s:string){return s.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().trim();}
function formatDate(s:string){return new Date(s).toLocaleString();}
function matchesRegion(alert:WeatherAlert,zoneId:string,zoneName:string) {
  if(!zoneId)return true;
  if(alert.zoneId===zoneId || normalized(alert.area)===normalized(zoneName))return true;
  // Regional alerts may split a standard city into smaller subdivisions.
  // Name matching is indicative, NOT a geofence or an official all-clear.
  const terms=normalized(zoneName).replace(/^city of /,"").split(" - ").filter(t=>t.length>=4);
  return terms.some(t=>(" "+normalized(alert.area).replace(/[^a-z0-9]+/g," ")+" ").includes(" "+t.replace(/[^a-z0-9]+/g," ")+" "));
}
function stateText(state:string,checkedAt:string|null,ttl:number,now:number) {
  if(state==="disabled")return "This feed has not been enabled yet.";
  if(!checkedAt||now-Date.parse(checkedAt)>=ttl||state==="unavailable")return "Feed unavailable or out of date. Check the official source directly.";
  return state==="partial"?"Partial feed. Some notices could not be verified; check the official source directly.":"Last checked "+formatDate(checkedAt)+".";
}
function LocalAlertsScreen(){
  const [province,setProvince]=useState("ALL"),[zone,setZone]=useState(""),[cityQuery,setCityQuery]=useState("");
  const [result,setResult]=useState<LocalAlertsResult|null>(null),[failed,setFailed]=useState(false),[loading,setLoading]=useState(false);
  const [now,setNow]=useState(()=>Date.now()),[limit,setLimit]=useState(30);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>{
    let mounted=true;
    async function refresh(){
      if(document.hidden||active.current)return;
      const controller=new AbortController();active.current=controller;
      setLoading(true);setFailed(false);setNow(Date.now());
      try{const data=await api<LocalAlertsResult>("/api/local-alerts",{signal:controller.signal,cache:"no-store"});if(mounted&&!controller.signal.aborted){setResult(data);setNow(Date.now());}}
      catch{if(mounted&&!controller.signal.aborted){setFailed(true);setResult(null);}}
      finally{if(active.current===controller)active.current=null;if(mounted)setLoading(false);}
    }
    const visibility=()=>{if(!document.hidden)void refresh();else active.current?.abort();};
    void refresh();const poll=window.setInterval(()=>void refresh(),2*60_000);
    const expiry=window.setInterval(()=>setNow(Date.now()),30_000);
    document.addEventListener("visibilitychange",visibility);
    const manual=()=>void refresh();
    window.addEventListener("giver-local-alert-refresh",manual);
    return()=>{mounted=false;active.current?.abort();active.current=null;window.clearInterval(poll);window.clearInterval(expiry);document.removeEventListener("visibilitychange",visibility);window.removeEventListener("giver-local-alert-refresh",manual);};
  },[]);
  const selections=useMemo(()=>{
    const list=zones.filter(z=>(province==="ALL"||z.province===province));
    // Include current source areas that differ from the standard zone catalogue.
    for(const alert of result?.weather.items??[])if((province==="ALL"||alert.province===province)&&!list.some(z=>z.id===alert.zoneId))list.push({id:alert.zoneId,province:alert.province,name:alert.area});
    return list.sort((a,b)=>a.name.localeCompare(b.name));
  },[province,result]);
  const selected=selections.find(z=>z.id===zone);
  const displayZones=selections.filter(z=>!cityQuery||normalized(z.name).includes(normalized(cityQuery))||z.id===zone);
  const weatherFresh=Boolean(result?.weather.checkedAt && now-Date.parse(result.weather.checkedAt)<WEATHER_TTL_MS && ["available","partial"].includes(result.weather.state));
  const roadsFresh=Boolean(result?.roads.checkedAt && now-Date.parse(result.roads.checkedAt)<ROAD_TTL_MS && ["available","partial"].includes(result.roads.state));
  const weather=(weatherFresh?result?.weather.items??[]:[]).filter(a=>Date.parse(a.expiresAt)>now&&(province==="ALL"||a.province===province)&&(!selected||a.province===selected.province&&matchesRegion(a,selected.id,selected.name)));
  const showRoads=(!selected&&(province==="ALL"||province==="ON"))||Boolean(selected?.province==="ON"&&normalized(selected.name).includes("toronto"));
  const roads=(roadsFresh&&showRoads?result?.roads.items??[]:[]).filter(a=>Date.parse(a.expiresAt)>now);
  return <>
    <div className="topbar spread"><h1>Local Alerts</h1><Link href="/cabins/local-news" className="ghost">Local News Cabin</Link></div>
    <section className="panel stack" aria-label="Local alerts information">
      <strong>Official information for your community</strong>
      <p>Choose a province or a city and surrounding region. Giv’er does not access your GPS, save your selection or send it to the data providers.</p>
      <p className="small muted">Supplementary information only. This is not Alert Ready, not a replacement for emergency services, and is not an all-clear. In an immediate emergency call 911. Always check official instructions. No push notifications or automatic posts.</p>
      <label htmlFor="alert-province">Province or territory</label>
      <select className="field" id="alert-province" value={province} onChange={e=>{setProvince(e.target.value);setZone("");setCityQuery("");setLimit(30);}}>
        {PROVINCES.map(p=><option key={p.code} value={p.code}>{p.name}</option>)}
      </select>
      <label htmlFor="alert-city-search">Find an official city or forecast region (optional)</label>
      <input className="field" id="alert-city-search" value={cityQuery} maxLength={80} placeholder="e.g. Belleville, Toronto, Halifax" onChange={e=>setCityQuery(e.target.value)}/>
      <label htmlFor="alert-zone">Select a city or forecast region</label>
      <select className="field" id="alert-zone" value={zone} onChange={e=>{setZone(e.target.value);setLimit(30);}}>
        <option value="">All regions in selected area</option>
        {displayZones.map(z=><option key={z.id} value={z.id}>{z.name} ({z.province})</option>)}
      </select>
      <span className="small muted">City selection matches official region names, not exact boundaries. Select the whole province to check additional alerts.</span>
      <button type="button" className="ghost" disabled={loading} onClick={()=>window.dispatchEvent(new Event("giver-local-alert-refresh"))}>{loading?"Checking…":"Refresh official feeds"}</button>
      {failed?<p role="alert">Alerts could not be loaded. Check the official sources below.</p>:null}
    </section>
    <section className="panel stack" aria-label="Weather alerts">
      <div className="spread"><h2>Weather warnings and advisories</h2><span className="badge">Canada</span></div>
      <p className="small muted">Source: Environment and Climate Change Canada. <a href={WEATHER_SOURCE} target="_blank" rel="noopener noreferrer">Official weather alerts ↗</a> · <a href={WEATHER_LICENCE} target="_blank" rel="noopener noreferrer">Contains information licensed under the Open Government Licence – Canada.</a></p>
      <p role="status" className="small muted">{result?stateText(result.weather.state,result.weather.checkedAt,WEATHER_TTL_MS,now):"Checking official weather feed…"}</p>
      {weatherFresh&&!weather.length?<p>No matching alerts in this snapshot. This does not mean conditions are safe.</p>:null}
      {weather.slice(0,limit).map(a=><article key={a.id} className="panel stack">
        <div className="row"><strong style={{textTransform:"capitalize"}}>{a.title}</strong><span className="badge" style={{textTransform:"capitalize"}}>{a.colour?a.colour+" · ":""}{a.type}</span></div>
        <span>{a.area}, {provinceName(a.province)}</span>
        <span className="small muted">Issued {formatDate(a.issuedAt)} · Expires {formatDate(a.expiresAt)}</span>
        <a href={a.sourceUrl} target="_blank" rel="noopener noreferrer">Read official warning and instructions ↗</a>
      </article>)}
      {weather.length>limit?<button type="button" className="ghost" onClick={()=>setLimit(n=>n+30)}>Show more weather alerts</button>:null}
    </section>
    {showRoads?<section className="panel stack" aria-label="Toronto scheduled road closures">
      <div className="spread"><h2>Planned road closures</h2><span className="badge">Toronto pilot</span></div>
      <p className="small muted">Only planned construction closure windows from the City of Toronto. Not live traffic conditions; hours may vary. <a href={ROAD_SOURCE} target="_blank" rel="noopener noreferrer">Official closure schedule ↗</a> · <a href={ROAD_LICENCE} target="_blank" rel="noopener noreferrer">Contains information licensed under the Open Government Licence – Toronto.</a></p>
      <p role="status" className="small muted">{result?stateText(result.roads.state,result.roads.checkedAt,ROAD_TTL_MS,now):"Checking official road feed…"}</p>
      {roadsFresh&&!roads.length?<p>No matching planned closure windows in this snapshot. Check the city’s official map for current conditions.</p>:null}
      {roads.slice(0,30).map(r=><article className="panel stack" key={r.id}><strong>{r.road}</strong><span>{r.district}</span><span className="small muted">Scheduled window: {formatDate(r.startsAt)} to {formatDate(r.expiresAt)}</span><a href={ROAD_SOURCE} target="_blank" rel="noopener noreferrer">Check official closure schedule ↗</a></article>)}
      {roads.length>30?<a href={ROAD_SOURCE} target="_blank" rel="noopener noreferrer">See all closure windows on the City’s website ↗</a>:null}
    </section>:null}
    <section className="panel stack" aria-label="Other official safety resources"><h2>More official sources</h2><p className="small muted">Links only for now. Not part of the automatic feed.</p>
      <a href="https://www.alertready.ca/" target="_blank" rel="noopener noreferrer">Alert Ready · Canada</a>
      <a href="https://ottawa.ca/OttawaAlert" target="_blank" rel="noopener noreferrer">Ottawa Alert</a>
      <a href="https://www.calgary.ca/safety/staying-informed.html" target="_blank" rel="noopener noreferrer">Calgary emergency information</a>
      <a href="https://www.emergencyinfobc.gov.bc.ca/" target="_blank" rel="noopener noreferrer">EmergencyInfoBC</a>
      <a href="https://511on.ca/" target="_blank" rel="noopener noreferrer">Ontario 511 travel information</a>
    </section>
  </>;
}
export default function LocalAlertsPage(){const{me}=useMe();return me?<LocalAlertsScreen key={me.id}/>:null;}
