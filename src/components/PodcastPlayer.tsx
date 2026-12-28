"use client";
import {useEffect,useRef,useState} from "react";
export function PodcastPlayer({id,mode="ordinary",reportId}:{id:string;mode?:"ordinary"|"own"|"review"|"report";reportId?:string}){
 const ref=useRef<HTMLAudioElement>(null),[open,setOpen]=useState(false),[error,setError]=useState("");
 function stop(){const a=ref.current;if(a){a.pause();a.removeAttribute("src");a.load();}setOpen(false);}
 useEffect(()=>{const a=ref.current;const onHidden=()=>{if(document.hidden)a?.pause();};document.addEventListener("visibilitychange",onHidden);return()=>{document.removeEventListener("visibilitychange",onHidden);if(a){a.pause();a.removeAttribute("src");a.load();}};},[]);
 function start(){const a=ref.current;if(!a)return;setError("");setOpen(true);const params=new URLSearchParams({mode});if(reportId)params.set("report",reportId);a.src="/api/podcasts/audio/"+encodeURIComponent(id)+"?"+params;void a.play().catch(()=>{/* native controls remain available after a manual gesture */});}
 return <div className="stack"><audio ref={ref} controls controlsList="nodownload" preload="none" hidden={!open} style={{width:"100%",maxWidth:"100%"}} aria-label="Podcast audio" onError={()=>{setError("Recording unavailable or pilot playback capacity reached.");stop();}}/>
 {!open?<button className="primary" type="button" onClick={start}>▶ Play episode</button>:<button className="ghost" type="button" onClick={stop}>Close player</button>}{error?<p className="small error" role="alert">{error}</p>:null}</div>;
}
