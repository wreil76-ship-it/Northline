"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { canReviewReports } from "@/lib/staff-navigation";

type Item = {id:string;mime:string;handle:string;createdAt:string;avatar:boolean|null;ownMedia:boolean};
type Queue = {enabled:boolean;items:Item[];hasMore:boolean;summary:{pending:number;legacy:number;photos:number;videos:number;avatars:number;oldest:string|null}};
export default function MediaReviewPage() {
  const {me}=useMe();
  const allowed=canReviewReports(me);
  const [queue,setQueue]=useState<Queue|null>(null);
  const [page,setPage]=useState(1);
  const [revision,setRevision]=useState(0);
  const [preview,setPreview]=useState<string|null>(null);
  const [inspected,setInspected]=useState(false);
  const [note,setNote]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let current=true;
    setQueue(null);setPreview(null);setNote("");setInspected(false);
    if (allowed) api<Queue>("/api/moderation/media?page="+page)
      .then(value=>{if(current)setQueue(value);})
      .catch(e=>{if(current)setError((e as Error).message);});
    return ()=>{current=false;};
  },[allowed,page,revision]);
  async function decide(item:Item,action:"approve"|"reject"){
    if (busy || item.ownMedia || preview !== item.id || (action==="approve" && !inspected)) return;
    if (action==="reject" && note.trim().length<4){setError("Enter a short reason.");return;}
    if (!window.confirm(action==="approve"?"Share this reviewed attachment according to existing account privacy controls?":"Keep this attachment private and mark it not approved?"))return;
    setBusy(true);setError("");
    try{
      await api("/api/moderation/media/"+encodeURIComponent(item.id),{method:"POST",body:JSON.stringify({action,note,confirm:true})});
      setPage(1);setRevision(old=>old+1);
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  if(!me)return null;
  if(!allowed)return <div className="empty">Moderator access required.</div>;
  return <>
    <div className="topbar"><h1>Media safety review</h1></div>
    <nav className="panel row" aria-label="Moderator tools">
      <Link href="/moderation" className="ghost">Reports</Link>
      <Link href="/context-review" className="ghost">Context Notes</Link>
      <Link href="/moderation/media" aria-current="page" className="ghost">Media review</Link>
    </nav>
    <section className="panel stack">
      <p>{queue?.enabled?"Uploads awaiting review are private.":"Before activation, this page shows counts only. Existing unreviewed attachments keep their current visibility."} Some may contain harmful material. Open only what you need to review. Do not download or use outside services, and do not approve your own uploads.</p>
      {queue?.summary?<p>Pending legacy and new material: {queue.summary.pending} total ({queue.summary.photos} photos, {queue.summary.videos} clips, {queue.summary.avatars} profile photos); {queue.summary.legacy} unreviewed legacy files. {queue.summary.oldest? "Oldest: "+new Date(queue.summary.oldest).toLocaleString():"No eligible backlog."}</p>:null}
      {error?<p role="alert">{error}</p>:null}
      {!queue?<p>Loading…</p>:!queue.enabled?<p>Media review is not enabled.</p>:queue.items.length===0?<p>No pending attachments on this page.</p>:queue.items.map(item=>
        <article key={item.id} className="panel stack">
          <p><strong>@{item.handle}</strong> · {item.avatar?"Profile picture":item.mime==="video/mp4"?"Video":"Photo"} · {new Date(item.createdAt).toLocaleString()}</p>
          {preview===item.id?<>
            {item.mime==="video/mp4"?
              <video controls playsInline preload="none" onEnded={()=>setInspected(true)} onError={()=>setInspected(false)} className="post-video" src={"/api/media/"+item.id+"?review=1"}/>:
              // eslint-disable-next-line @next/next/no-img-element
              <img onLoad={()=>setInspected(true)} onError={()=>setInspected(false)} src={"/api/media/"+item.id+"?review=1"} alt="Attachment awaiting review" style={{maxWidth:"100%",maxHeight:360,objectFit:"contain"}}/>}
            <label>Review note <textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={500}/></label>
            {item.ownMedia?<p>Another moderator must review this upload.</p>:<div className="row">
              <button disabled={busy||!inspected} onClick={()=>void decide(item,"approve")}>Approve after inspection</button>
              <button disabled={busy} onClick={()=>void decide(item,"reject")}>Reject with reason</button>
            </div>}
            <button disabled={busy} onClick={()=>{setPreview(null);setNote("");setInspected(false);}}>Close preview</button>
          </>:<button disabled={busy} onClick={()=>{setPreview(item.id);setNote("");setError("");setInspected(false);}}>Show attachment</button>}
        </article>)}
      {queue?.enabled?<div className="row"><button disabled={page<=1||busy} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page}</span><button disabled={!queue.hasMore||busy} onClick={()=>setPage(p=>p+1)}>Next</button></div>:null}
    </section>
  </>;
}
