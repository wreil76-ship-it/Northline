"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
type Case = {id:string;reportRef:string;targetType:string;state:"active"|"purge_pending"|"released";selectedMediaKind:string|null;lawfulUntil:string;authority:string;rationale:string;reviewDue:boolean};
type Candidate = {reportRef?:string;targetType?:string;available?:boolean;attachments?:{id:string;mime:string;position:number}[];existing?:Case};
type Event = {action:string;lawfulUntil:string;authority:string;rationale:string;createdAt:string};
const endpoint="/api/admin/child-safety-holds";
export default function SafeguardingPage(){
  const [cases,setCases]=useState<Case[]>([]),[ready,setReady]=useState(false),[report,setReport]=useState(""),[candidate,setCandidate]=useState<Candidate|null>(null);
  const [selected,setSelected]=useState(""),[events,setEvents]=useState<Event[]>([]),[media,setMedia]=useState("");
  const [authority,setAuthority]=useState(""),[rationale,setRationale]=useState(""),[until,setUntil]=useState(""),[confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const current=cases.find(item=>item.id===selected);
  async function reload(){const data=await api<{cases:Case[]}>(endpoint,{cache:"no-store"});setCases(data.cases);setReady(true);}
  async function findReport(ref:string){setBusy(true);setError("");setCandidate(null);setMedia("");setConfirmed(false);
    try{const result=await api<Candidate>(endpoint+"?report="+encodeURIComponent(ref),{cache:"no-store"});setCandidate(result);if(result.existing)setSelected(result.existing.id);}
    catch{setError("Restricted case unavailable.");}finally{setBusy(false);}
  }
  useEffect(()=>{let mounted=true;api<{cases:Case[]}>(endpoint,{cache:"no-store"}).then(data=>{if(mounted){setCases(data.cases);setReady(true);const ref=new URLSearchParams(window.location.search).get("report");if(ref){setReport(ref);void findReport(ref);}}}).catch(()=>{if(mounted)setError("Restricted safeguarding access is unavailable.");});return()=>{mounted=false;};},[]);
  async function selectCase(id:string){setSelected(id);setConfirmed(false);setEvents([]);if(!id)return;try{const data=await api<{events:Event[]}>(endpoint+"?case="+encodeURIComponent(id),{cache:"no-store"});setEvents(data.events);}catch{setError("Case audit unavailable.");}}
  async function mutate(action:"create"|"extend"|"dispose"|"retryPurge"){
    if(busy||!confirmed)return;setBusy(true);setError("");setNotice("");
    try{
      const data=await api<{caseId:string;state:string}>(endpoint,{method:"POST",body:JSON.stringify({
        action,caseId:selected,reportId:report,mediaId:media||null,authority,rationale,lawfulUntil:until,confirmed:true
      })});
      setNotice(data.state==="released"?"Selected evidence disposition complete. No content restored.":data.state==="active"?"Restricted case saved.":"File disposition pending.");
      setCandidate(null);setAuthority("");setRationale("");setUntil("");setConfirmed(false);
      await reload();if(data.caseId)await selectCase(data.caseId);
    }catch(err){setError((err as Error).message||"No success confirmed. Refresh case status.");try{await reload();}catch{}}
    finally{setBusy(false);}
  }
  return <div className="stack">
    <div className="topbar spread"><h1>Restricted safeguarding</h1><Link className="ghost" href="/moderation">Moderation</Link></div>
    {error?<p className="panel error" role="alert">{error}</p>:null}{notice?<p className="panel ok" role="status">{notice}</p>:null}
    {ready?<><div className="panel stack">
      <p>Owner-only metadata. Never download, preview, copy or paste suspected illegal material here. Follow the applicable authority's reporting and preservation directions. This tool quarantines only the selected existing evidence; it does not send reports to authorities or determine legal compliance.</p>
      <label>Child safety report reference<input className="field" value={report} onChange={e=>{setReport(e.target.value);setCandidate(null);setMedia("");setConfirmed(false);}} /></label>
      <button className="ghost" disabled={busy||!report} onClick={()=>void findReport(report)}>Check existing report reference</button>
      {candidate?.available?<div className="stack">
        <p className="small">Existing {candidate.targetType} report. No content preview.</p>
        {candidate.targetType==="post"?<label>One selected existing attachment (if needed)<select className="field" value={media} onChange={e=>{setMedia(e.target.value);setConfirmed(false);}}>
          <option value="">None — selected post only</option>{candidate.attachments?.map((item,index)=><option key={item.id} value={item.id}>{index+1}. {item.mime==="video/mp4"?"Video":"Photo"} • slot {item.position}</option>)}
        </select></label>:null}
      </div>:candidate&&!candidate.existing?<p>Referenced evidence is no longer available. Do not reconstruct or collect it.</p>:null}
    </div><div className="panel stack">
      <h2>Cases and review dates</h2>
      <button className="ghost" disabled={busy} onClick={()=>void reload().catch(()=>setError("Could not refresh case metadata."))}>Refresh case list</button>
      <label>Case<select className="field" value={selected} onChange={e=>void selectCase(e.target.value)}><option value="">Select a case</option>
        {cases.map(item=><option key={item.id} value={item.id}>{item.reportRef} · {item.state}{item.reviewDue?" · REVIEW DUE":""}</option>)}</select></label>
      {current?<><p>State: {current.state}. Lawful-until: {current.lawfulUntil}{current.reviewDue?" (review due; check authority instructions now).":""}</p>
      <p className="small">Authority: {current.authority}. Rationale: {current.rationale}.</p>
      {events.map((item,i)=><p key={i} className="small muted">{item.action} · {item.createdAt} · {item.lawfulUntil} · {item.authority} · {item.rationale}</p>)}</>:null}
    </div><div className="panel stack">
      <h2>Explicit decision</h2>
      <p className="small">Use a specific lawful authority or case reference and minimal rationale. Never paste suspected content, URLs, victim names, or files. The lawful-until date is not a default retention period. A due case requires review and a documented lawful disposition.</p>
      <label>Authority or case reference<input className="field" maxLength={240} value={authority} onChange={e=>{setAuthority(e.target.value);setConfirmed(false);}}/></label>
      <label>Necessary preservation or disposition rationale<input className="field" maxLength={240} value={rationale} onChange={e=>{setRationale(e.target.value);setConfirmed(false);}}/></label>
      <label>Lawful until (required for create or extend)<input className="field" type="date" value={until} onChange={e=>{setUntil(e.target.value);setConfirmed(false);}}/></label>
      <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I authorize the specific selected decision under the applicable lawful basis. No content will be restored by disposition.</label>
      {candidate?.available&&!candidate.existing?<button className="primary" disabled={busy||!confirmed||!authority||!rationale||!until} onClick={()=>void mutate("create")}>Quarantine selected evidence</button>:null}
      {current?.state==="active"?<><button className="ghost" disabled={busy||!confirmed||!authority||!rationale||!until} onClick={()=>void mutate("extend")}>Extend lawful-until date</button>
        <button className="danger" disabled={busy||!confirmed||!authority||!rationale} onClick={()=>void mutate("dispose")}>Authorize permanent disposition</button></>:null}
      {current?.state==="purge_pending"?<button className="danger" disabled={busy||!confirmed} onClick={()=>void mutate("retryPurge")}>Retry previously authorized file disposition</button>:null}
    </div></>:null}
  </div>;
}
