"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

type Stream = {id:string;handle:string;title:string;expiresAt:string;isMine:boolean;viewerCount:number;viewerLimit:number;watching:boolean};
type State = {
  available:boolean; mode?:"simulation"; canApprove?:boolean; canModerate?:boolean; approved?:boolean;
  limits?:{maxMinutes:number;viewerLimit:number};
  streams?:Stream[];
  moderation?:Array<{id:string;handle:string;title:string;reportCount:number}>;
  reserves?:{day:number;month:number;storage:number;dailyLimit:number;monthlyLimit:number;storageMonthlyLimit:number};
};

export default function LiveRehearsal() {
  const {me}=useMe();
  const [state,setState]=useState<State|null>(null);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [handle,setHandle]=useState("");
  const [title,setTitle]=useState("");
  const [minutes,setMinutes]=useState(5);
  const [category,setCategory]=useState("harassment");
  const load=useCallback(async()=>{
    try { setState(await api<State>("/api/live",{cache:"no-store"})); }
    catch { setState({available:false}); }
  },[]);
  useEffect(()=>{
    setState(null);
    if (!me) return;
    void load();
    const timer=window.setInterval(()=>{if(!document.hidden) void load();},5000);
    return ()=>clearInterval(timer);
  },[me?.id,load]); // refresh while viewing, never renew a seat silently
  async function change(body:Record<string,unknown>,ok:string) {
    setBusy(true); setMessage("");
    try { await api("/api/live",{method:"POST",body:JSON.stringify(body)}); setMessage(ok); }
    catch (err) { setMessage(err instanceof Error ? err.message : "Rehearsal unavailable."); }
    finally { await load(); setBusy(false); }
  }
  if(!me) return null;
  return <>
    <div className="topbar"><h1>Giv’er Live</h1></div>
    {!state ? <div className="panel" role="status">Checking availability…</div> : !state.available ?
      <div className="panel stack"><h2>Not available yet</h2><p>Live broadcasting has not launched.</p><Link className="ghost" href="/">Back to Home</Link></div> :
      <>
        <section className="panel stack">
          <h2>Private local rehearsal</h2>
          <p>Test the approval, viewing and safety flow. No video is broadcast or recorded, no camera or microphone is used, and no provider is connected. This incurs no streaming charges.</p>
          <p className="muted small">One simulated broadcast at a time, up to {state.limits?.maxMinutes} minutes and {state.limits?.viewerLimit} simulated viewers.</p>
          {message ? <p role="status">{message}</p>:null}
        </section>
        {state.canApprove ? <section className="panel stack">
          <h2>Owner controls</h2>
          <label htmlFor="live-handle">Exact member handle (without @)</label>
          <input id="live-handle" className="field" value={handle} onChange={e=>setHandle(e.target.value)} maxLength={20} />
          <div className="row">
            <button className="primary" disabled={busy||!handle.trim()} onClick={()=>change({action:"approve",handle:handle.trim().toLowerCase()},"Rehearsal broadcaster approved.")}>Approve broadcaster</button>
            <button className="ghost" disabled={busy||!handle.trim()} onClick={()=>change({action:"revoke",handle:handle.trim().toLowerCase()},"Approval revoked; active rehearsal stopped.")}>Revoke approval</button>
          </div>
          {state.reserves ? <div className="stack">
            <h3>Reserved minutes (simulation only)</h3>
            <p>Daily delivery: {state.reserves.day} / {state.reserves.dailyLimit}</p>
            <p>Monthly delivery: {state.reserves.month} / {state.reserves.monthlyLimit}</p>
            <p>Monthly recording: {state.reserves.storage} / {state.reserves.storageMonthlyLimit}</p>
            <p className="small muted">Full capacity is reserved before starting and never refunded when a rehearsal ends early.</p>
          </div>:null}
        </section>:null}
        {state.approved && !state.streams?.some(s=>s.isMine) ? <section className="panel stack">
          <h2>Start a simulated broadcast</h2>
          <form className="stack" onSubmit={e=>{e.preventDefault();void change({action:"start",title,minutes},"Rehearsal started.");}}>
            <label htmlFor="live-title">Broadcast title</label><input className="field" id="live-title" required minLength={3} maxLength={80} value={title} onChange={e=>setTitle(e.target.value)}/>
            <label htmlFor="live-duration">Duration (minutes)</label><input id="live-duration" className="field" type="number" min={1} max={state.limits?.maxMinutes??1} required value={minutes} onChange={e=>setMinutes(Number(e.target.value))}/>
            <button className="primary" disabled={busy||Boolean(state.streams?.length)} type="submit">Start rehearsal</button>
          </form>
        </section>:null}
        <section className="panel stack"><h2>On now</h2>
          {!state.streams?.length ? <p>No rehearsals are live.</p>:null}
          {state.streams?.map(s=><div key={s.id} className="quote stack">
            <h3>{s.title}</h3><p className="small muted">@{s.handle} · Simulated · {s.viewerCount}/{s.viewerLimit} seats</p>
            <p className="small">Scheduled end: {new Date(s.expiresAt).toLocaleTimeString()}</p>
            {s.isMine ? <button className="ghost" disabled={busy} onClick={()=>change({action:"stop",streamId:s.id},"Rehearsal stopped.")}>End my broadcast</button>:
              <>
                <button className="primary" disabled={busy||(!s.watching&&s.viewerCount>=s.viewerLimit)} onClick={()=>change({action:"join",streamId:s.id},"Simulated seat reserved for 30 seconds.")}>{s.watching?"Renew seat":"Reserve viewing seat"}</button>
                {s.watching ? <button className="ghost" disabled={busy} onClick={()=>change({action:"leave",streamId:s.id},"Seat released.")}>Leave rehearsal</button>:null}
                <label htmlFor="live-report">Report category</label>
                <select id="live-report" className="field" value={category} onChange={e=>setCategory(e.target.value)}>
                  {["doxxing","harassment","threats","impersonation","spam","other"].map(c=><option key={c} value={c}>{c}</option>)}
                </select>
                <button className="ghost" disabled={busy} onClick={()=>change({action:"report",streamId:s.id,category},"Report received privately.")}>Report this broadcast</button>
                <Link className="ghost" href={`/u/${s.handle}`}>Open profile to block or mute</Link>
              </>}
          </div>)}
        </section>
        {state.canModerate ? <section className="panel stack">
          <h2>Moderator controls</h2>
          {!state.moderation?.length ? <p>Nothing currently live.</p>:null}
          {state.moderation?.map(s=><div key={s.id} className="quote stack">
            <h3>{s.title}</h3><p>@{s.handle} · {s.reportCount} private reports</p>
            <button className="ghost" disabled={busy} onClick={()=>{if(window.confirm("Stop this simulated broadcast for all viewers?")) void change({action:"stop",streamId:s.id},"Rehearsal stopped for everyone.");}}>Stop broadcast</button>
          </div>)}
        </section>:null}
      </>
    }
  </>;
}
