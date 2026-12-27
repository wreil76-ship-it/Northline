"use client";

import { useEffect,useState } from "react";
import { api } from "@/lib/client";
import type { EngagementOverview } from "@/lib/engagement-types";

const labels={home:"Home",search:"Search",cabins:"Cabins",jukebox:"The Jukebox",news:"News"};
export function EngagementAdmin() {
  const [data,setData]=useState<EngagementOverview|null>(null);
  const [error,setError]=useState("");
  async function refresh() {
    setError("");
    try {setData(await api<EngagementOverview>("/api/admin/engagement"));}
    catch {setError("Usage totals could not be loaded.");}
  }
  useEffect(()=>{void refresh();},[]);
  const today=data?.days.at(-1);
  return <section className="panel stack" aria-label="Community engagement">
    <div className="spread"><h2>Community engagement</h2><button className="ghost" type="button" onClick={()=>void refresh()}>Refresh</button></div>
    <p className="small muted">Optional, signed-in website usage only. Not all visitors are counted. Days use UTC. A new estimated visit starts after 30 minutes without a sample; active minutes are not exact session lengths. Anonymous visitors and native apps are not included.</p>
    {error?<p className="error">{error}</p>:null}
    {!data?<p className="muted">Loading usage totals…</p>:null}
    {data && today ? <>
      <div className="stat-grid">
        <div className="stat"><span>Today's active members</span><b>{today.members}</b></div>
        <div className="stat"><span>Estimated visits today</span><b>{today.visits??"—"}</b></div>
        <div className="stat"><span>Returned from yesterday</span><b>{today.returnedYesterday??"—"}</b></div>
        <div className="stat"><span>Avg. active minutes / member</span><b>{today.averageActiveMinutes??"—"}</b></div>
        <div className="stat"><span>Avg. active minutes / visit</span><b>{today.averageVisitMinutes??"—"}</b></div>
      </div>
      <p className="small muted">Visit, return and time estimates are hidden for days with fewer than {data.minimumCohort} participating members.</p>
      <h3>Daily active members</h3>
      <div className="signup-bars" role="img" aria-label="Daily active members over the last 14 UTC days">
        {data.days.map(d=><div className="signup-bar" key={d.day} title={d.day+": "+d.members+" active members"}><span style={{height:Math.max(6,100*d.members/Math.max(1,...data.days.map(x=>x.members)))+"%"}}/><small>{d.members}</small><em>{d.day.slice(8)}</em></div>)}
      </div>
      <div style={{overflowX:"auto"}}>
        <table style={{width:"100%",textAlign:"left",fontSize:"0.85rem",whiteSpace:"nowrap"}}>
          <thead><tr><th>UTC day</th><th>Members</th><th>Visits</th><th>Returned</th><th>Avg. min/visit</th></tr></thead>
          <tbody>{[...data.days].reverse().map(d=><tr key={d.day}><td>{d.day}</td><td>{d.members}</td><td>{d.visits??"—"}</td><td>{d.returnedYesterday??"—"}</td><td>{d.averageVisitMinutes??"—"}</td></tr>)}</tbody>
        </table>
      </div>
      <h3>Popular sections · last 7 days</h3>
      <p className="small muted">Total sampled active minutes by section; individual browsing histories are never shown. Small daily cohorts and tiny totals are omitted.</p>
      {data.features.length?<ul>{data.features.map(f=><li key={f.feature}>{labels[f.feature]}: {f.activeMinutes} min</li>)}</ul>:<p className="muted">Not enough usage yet.</p>}
    </>:null}
  </section>;
}
