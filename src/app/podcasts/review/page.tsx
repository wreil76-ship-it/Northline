"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {api} from "@/lib/client";
import {useMe} from "@/components/AppFrame";
import {canReviewReports} from "@/lib/staff-navigation";
import {PodcastPlayer} from "@/components/PodcastPlayer";
import {PodcastReport} from "@/components/PodcastReport";
type Episode={id:string;title:string;description:string;showTitle:string;showDescription:string;creator:string;durationMs:number};
function Queue(){const [info,setInfo]=useState<{enabled:boolean;episodes:Episode[]}|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState<string|null>(null),[playerRevision,setPlayerRevision]=useState(0);
 async function reload(){try{setInfo(await api("/api/podcasts/review",{cache:"no-store"}));}catch(e){setError((e as Error).message);}}useEffect(()=>{void reload();},[]);
 async function decide(id:string,action:string){if(busy||confirm!==id)return;setBusy(true);try{await api("/api/podcasts/review",{method:"POST",body:JSON.stringify({id,action,confirmed:true})});setConfirm(null);setError("");await reload();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <div className="stack"><div className="topbar spread"><h1>Podcast review</h1><Link href="/moderation" className="ghost">Moderation</Link></div><p className="panel">Review the full original spoken recording and its metadata before approving. Creator rights attestation is not independent rights verification. If uncertain, reject or use the reporting process. Do not replay suspected prohibited material.</p>{error?<p className="error" role="alert">{error}</p>:null}{info&&!info.enabled?<p>Podcast hosting is paused.</p>:info?.episodes.map(e=><article key={e.id} className="panel stack"><h2>{e.title}</h2><p>{e.showTitle} · @{e.creator} · {Math.ceil(e.durationMs/1000)} seconds</p><p>Show description: {e.showDescription}</p><p>Episode description: {e.description}</p><PodcastPlayer key={playerRevision+e.id} id={e.id} mode="review"/><PodcastReport id={e.id} onReported={()=>{setPlayerRevision(n=>n+1);void reload();}}/><label><input type="checkbox" checked={confirm===e.id} onChange={ev=>setConfirm(ev.target.checked?e.id:null)}/> I have reviewed this exact recording and confirm my review decision.</label><div className="row"><button disabled={busy||confirm!==e.id} className="primary" onClick={()=>void decide(e.id,"approve")}>Approve episode</button><button disabled={busy||confirm!==e.id} className="danger" onClick={()=>void decide(e.id,"reject")}>Reject episode</button></div></article>)}{info?.enabled&&!info.episodes.length?<p className="empty">No independently reviewable episodes.</p>:null}</div>;
}
export default function PodcastReview(){const {me}=useMe();return canReviewReports(me)?<Queue key={me?.id}/>:<p>Moderator access required.</p>;}
