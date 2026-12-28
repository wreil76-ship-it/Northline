"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {api} from "@/lib/client";
import {useMe} from "@/components/AppFrame";
type Show={id:string;title:string;description:string;creator:string;saved:boolean};
function Directory(){
 const [data,setData]=useState<{enabled:boolean;canUpload:boolean;shows:Show[]}|null>(null),[error,setError]=useState(""),[saved,setSaved]=useState(false);
 useEffect(()=>{const c=new AbortController();api<typeof data>("/api/podcasts",{cache:"no-store",signal:c.signal}).then(r=>{if(!c.signal.aborted)setData(r);}).catch(e=>{if(!c.signal.aborted)setError(e.message);});return()=>c.abort();},[]);
 return <div className="stack"><div className="topbar spread"><h1>🎙️ Podcast Hub</h1><Link className="ghost" href="/podcasts/manage">{data?.canUpload?"My podcast studio":"Manage uploads"}</Link></div><p className="panel">Listen to original spoken audio uploaded by Giv’er creators. Episodes are hosted by Giv’er, not linked from another service. Playback is manual and no external player is required.</p>{error?<p className="error" role="alert">{error}</p>:null}{!data&&!error?<p className="empty">Loading shows…</p>:null}{data&&!data.enabled?<p className="panel muted">Podcast hosting is currently paused. Existing creators can still manage and remove uploads.</p>:data?<><div className="row"><button className={saved?"ghost":"primary"} onClick={()=>setSaved(false)}>Explore shows</button><button className={saved?"primary":"ghost"} onClick={()=>setSaved(true)}>My saved shows</button></div>{data.shows.filter(s=>!saved||s.saved).map(s=><Link key={s.id} className="panel row" href={`/podcasts/${s.id}`}><span aria-hidden="true" style={{fontSize:40}}>🎙️</span><span><h2>{s.title}</h2><p className="small muted">@{s.creator}</p><p>{s.description}</p></span></Link>)}{!data.shows.filter(s=>!saved||s.saved).length?<p className="empty">{saved?"No saved shows available.":"No approved shows yet. Creator uploads are reviewed before publication."}</p>:null}</>:null}</div>;
}
export default function PodcastHub(){const {me}=useMe();return me?<Directory key={me.id}/>:null;}
