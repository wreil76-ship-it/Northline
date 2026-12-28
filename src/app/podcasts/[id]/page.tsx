"use client";
import {useEffect,useState} from "react";
import {useParams} from "next/navigation";
import Link from "next/link";
import {api} from "@/lib/client";
import {useMe} from "@/components/AppFrame";
import {PodcastPlayer} from "@/components/PodcastPlayer";
import {PodcastReport} from "@/components/PodcastReport";
type Show={id:string;title:string;description:string;creator:string;saved:boolean};type Episode={id:string;title:string;description:string;durationMs:number;directAvailable?:boolean};
function Detail({id}:{id:string}){const [data,setData]=useState<{enabled:boolean;shows:Show[];episodes:Episode[]}|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[playerRevision,setPlayerRevision]=useState(0);
 async function load(){try{setData(await api("/api/podcasts?showId="+encodeURIComponent(id),{cache:"no-store"}));setError("");}catch(e){setData(null);setError((e as Error).message);}}
 useEffect(()=>{void load();},[id]);const show=data?.shows[0];
 async function save(){if(!show||busy)return;setBusy(true);try{await api("/api/podcasts",{method:"POST",body:JSON.stringify({action:"save_show",id:show.id,saved:!show.saved})});await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <div className="stack"><div className="topbar"><Link href="/podcasts" className="ghost">← Podcast Hub</Link></div>{error?<p className="error" role="alert">{error}</p>:null}{show?<><section className="panel stack"><span style={{fontSize:50}} aria-hidden="true">🎙️</span><h1>{show.title}</h1><p>Created by <Link href={`/u/${encodeURIComponent(show.creator)}`}>@{show.creator}</Link></p><p>{show.description}</p><button className="ghost" disabled={busy} onClick={()=>void save()}>{show.saved?"Remove saved show":"Save show"}</button><p className="small muted">Saved shows are private. Follow the creator on their Giv’er profile.</p></section><h2>Episodes</h2>{data?.episodes.map(e=><article key={e.id} className="panel stack"><h3>{e.title}</h3><p className="small muted">{Math.floor(e.durationMs/60000)}m {Math.floor(e.durationMs/1000)%60}s · Hosted recording</p><p>{e.description}</p><PodcastPlayer key={playerRevision+e.id} id={e.id} directAvailable={e.directAvailable===true}/><PodcastReport id={e.id} onReported={()=>{setPlayerRevision(n=>n+1);void load();}}/></article>)}</>:data&&!data.enabled?<p>Podcast hosting is paused.</p>:!error?<p className="empty">Loading show…</p>:null}</div>;
}
export default function ShowPage(){const {me}=useMe(),params=useParams<{id:string}>();return me&&params?.id?<Detail key={me.id+params.id} id={params.id}/>:null;}
