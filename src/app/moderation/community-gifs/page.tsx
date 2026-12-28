"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {useMe} from "@/components/AppFrame";
import {canReviewReports} from "@/lib/staff-navigation";
import {api} from "@/lib/client";
import {CommunityGifAttachment} from "@/components/CommunityGifAttachment";
type Item={id:string;title:string;handle:string;listed:boolean;durationMs:number};
export default function CommunityGifReview(){
 const {me}=useMe(),allowed=canReviewReports(me);
 const [items,setItems]=useState<Item[]>([]),[preview,setPreview]=useState<string|null>(null),[inspected,setInspected]=useState(false),[note,setNote]=useState(""),[elapsed,setElapsed]=useState(false),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function reload(){try{const r=await api<{items:Item[]}>("/api/moderation/community-gifs");setItems(r.items);}catch(e){setError((e as Error).message);}}
 useEffect(()=>{if(allowed)void reload();},[allowed]);
 useEffect(()=>{setElapsed(false);setLoaded(false);setInspected(false);if(!preview)return;const item=items.find(x=>x.id===preview);const timer=window.setTimeout(()=>setElapsed(true),Math.max(1000,(item?.durationMs??6000)+500));return()=>clearTimeout(timer);},[preview,items]);
 async function decide(item:Item,action:"approve"|"reject"){
   if(busy||item.handle===me?.handle||(action==="approve"&&(!elapsed||!loaded||!inspected))||(action==="reject"&&note.trim().length<4))return;
   if(!window.confirm(action==="approve"?"Approve this GIF after reviewing the full animation?":"Reject and keep this GIF inaccessible?"))return;
   setBusy(true);setError("");try{await api("/api/moderation/community-gifs",{method:"POST",body:JSON.stringify({id:item.id,action,note,confirm:true})});setPreview(null);setNote("");await reload();}catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <><div className="topbar"><h1>Community GIF review</h1></div><section className="panel stack"><Link href="/moderation">Reports</Link><p>Explicit pending review only. Never download or copy suspected abusive material. Use Report GIF to refer it; child safety reports immediately stop all previews.</p>
 {!allowed?<p>Moderator access required.</p>:<><button className="ghost" onClick={()=>{setPreview(null);void reload();}}>Refresh queue</button>{error?<p className="error" role="alert">{error}</p>:null}{items.map(item=><div className="panel stack" key={item.id}><p>@{item.handle} · {item.listed?"Community contribution":"Post attachment"} · {item.title||"GIF"}</p>
 {preview===item.id?<><img src={"/api/community-gifs/"+item.id+"?review=1"} alt="GIF awaiting review" onLoad={()=>setLoaded(true)} onError={()=>{setLoaded(false);setElapsed(false);setInspected(false);}} style={{maxWidth:"100%",maxHeight:320}}/>
 <CommunityGifAttachment gif={{id:item.id,title:"GIF",uploadedBy:null}} reportOnly onReported={()=>{setPreview(null);void reload();}}/>
 <label><input type="checkbox" checked={inspected} disabled={!elapsed||!loaded} onChange={e=>setInspected(e.target.checked)}/> I inspected the complete animation and metadata.</label>
 <label>Review reason<textarea className="field" value={note} maxLength={200} onChange={e=>setNote(e.target.value)}/></label>
 <button className="ghost" disabled={busy||item.handle===me?.handle||!inspected||!elapsed||!loaded} onClick={()=>void decide(item,"approve")}>Approve GIF</button><button className="danger" disabled={busy||item.handle===me?.handle||note.trim().length<4} onClick={()=>void decide(item,"reject")}>Reject GIF</button><button className="ghost" onClick={()=>setPreview(null)}>Close preview</button></>:<button className="ghost" disabled={item.handle===me?.handle} onClick={()=>setPreview(item.id)}>Show GIF</button>}</div>)}</>}
 </section></>;
}
