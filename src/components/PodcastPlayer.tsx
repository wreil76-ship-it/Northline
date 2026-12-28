"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {api} from "@/lib/client";

type PlaybackMode="ordinary"|"own"|"review"|"report";
type DirectGrant={playId:string;bootstrapToken:string;mediaOrigin:string};
const ID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const TOKEN=/^[a-f0-9]{64}$/;
function verifiedDirectOrigin(value:string){
 try{
  const u=new URL(value);
  if(u.username||u.password||u.pathname!=="/"||u.search||u.hash||u.protocol!=="https:")return null;
  if(u.origin==="https://listen.joingiver.ca")return u.origin;
  // A deliberately isolated two-host browser fixture. Never accept a caller-selected host.
  if(window.location.hostname==="giver.localhost"&&u.hostname==="listen.giver.localhost"&&u.port)return u.origin;
 }catch{/* refuse unknown destination */}
 return null;
}
const revokeGrant=(playId:string)=>api("/api/podcasts/direct",{method:"POST",body:JSON.stringify({action:"revoke",playId})}).catch(()=>undefined);

export function PodcastPlayer({id,mode="ordinary",reportId,directAvailable=false}:{id:string;mode?:PlaybackMode;reportId?:string;directAvailable?:boolean}){
 const audioRef=useRef<HTMLAudioElement>(null),generation=useRef(0),grantRef=useRef<string|null>(null),connectingRef=useRef(false),openRef=useRef(false);
 const [open,setOpen]=useState(false),[direct,setDirect]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const closeGrant=useCallback(()=>{const prior=grantRef.current;grantRef.current=null;if(prior)void revokeGrant(prior);},[]);
 const clearSource=useCallback(()=>{const a=audioRef.current;if(a){a.pause();a.removeAttribute("src");a.removeAttribute("crossorigin");a.load();}},[]);
 const stop=useCallback(()=>{generation.current++;connectingRef.current=false;openRef.current=false;closeGrant();clearSource();setOpen(false);setDirect(false);setBusy(false);setNotice("");},[closeGrant,clearSource]);
 useEffect(()=>{
  const onHidden=()=>{if(document.hidden){if(grantRef.current||connectingRef.current)stop();else audioRef.current?.pause();}};
  document.addEventListener("visibilitychange",onHidden);
  return()=>{document.removeEventListener("visibilitychange",onHidden);generation.current++;connectingRef.current=false;openRef.current=false;closeGrant();clearSource();};
 },[stop,closeGrant,clearSource]);
 useEffect(()=>{
  if(!direct||!open)return;
  let ended=false,running=false;
  const timer=setInterval(()=>{
   const playId=grantRef.current;if(ended||running||!playId||document.hidden)return;
   running=true;
   void api("/api/podcasts/direct",{method:"POST",body:JSON.stringify({action:"renew",playId})}).catch(()=>{
    if(!ended&&grantRef.current===playId){stop();setError("Direct playback permission expired or is unavailable. Choose playback again to reconnect.");}
   }).finally(()=>{running=false;});
  },45000);
  return()=>{ended=true;clearInterval(timer);};
 },[direct,open,stop]);
 function start(){
  const a=audioRef.current;if(!a||connectingRef.current)return;setError("");setNotice("");a.removeAttribute("crossorigin");openRef.current=true;setOpen(true);
  const params=new URLSearchParams({mode});if(reportId)params.set("report",reportId);
  a.src="/api/podcasts/audio/"+encodeURIComponent(id)+"?"+params;
  void a.play().catch(()=>{/* native controls remain available after a manual gesture */});
 }
 async function startDirect(){
  if(!directAvailable||mode!=="ordinary"||connectingRef.current||openRef.current)return;
  const epoch=++generation.current;
  connectingRef.current=true;setBusy(true);setError("");setNotice("");
  let grant:DirectGrant|undefined;
  try{
   grant=await api<DirectGrant>("/api/podcasts/direct",{method:"POST",body:JSON.stringify({action:"create",episodeId:id,mode:"ordinary"})});
   const origin=verifiedDirectOrigin(grant.mediaOrigin);
   if(!origin||!ID.test(grant.playId)||!TOKEN.test(grant.bootstrapToken))throw new Error("Direct grant invalid");
   if(generation.current!==epoch){void revokeGrant(grant.playId);return;}
   grantRef.current=grant.playId;
   // Single-use bootstrap in the POST body, never URL, storage, history or logs.
   const bootstrap=await fetch(origin+"/v1/play/bootstrap",{method:"POST",mode:"cors",credentials:"include",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",headers:{"Content-Type":"application/json"},body:JSON.stringify({playId:grant.playId,token:grant.bootstrapToken})});
   if(!bootstrap.ok)throw new Error("Direct bootstrap unavailable");
   if(generation.current!==epoch){void revokeGrant(grant.playId);return;}
   const a=audioRef.current;if(!a)throw new Error("Player unavailable");
   a.crossOrigin="use-credentials";a.src=origin+"/v1/play/"+encodeURIComponent(grant.playId);
   connectingRef.current=false;openRef.current=true;setBusy(false);setDirect(true);setOpen(true);
   void a.play().catch(()=>{if(generation.current===epoch)setNotice("Tap Play in the audio controls if playback has not started.");});
  }catch{
   if(generation.current===epoch){stop();setError("Direct playback could not connect. No automatic fallback was started. Choose regular Play if you prefer.");}
   else if(grant&&ID.test(grant.playId))void revokeGrant(grant.playId);
  }
 }
 return <div className="stack">
  <audio ref={audioRef} controls controlsList="nodownload" preload="none" hidden={!open} style={{width:"100%",maxWidth:"100%"}} aria-label="Podcast audio" onError={()=>{if(openRef.current){stop();setError("Recording unavailable or pilot playback capacity reached.");}}}/>
  {!open&&!busy?<><button className="primary" type="button" onClick={start}>▶ Play episode</button>{directAvailable&&mode==="ordinary"?<div className="stack"><button className="ghost" type="button" onClick={()=>void startDirect()}>Play directly from media server</button><p className="small muted">Optional direct delivery uses Giv’er’s separate media host, which receives your connection IP address and a temporary playback cookie, not your Giv’er login, email or profile. Giv’er still checks permission and capacity. Regular Play uses the existing Giv’er connection.</p></div>:null}</>:busy?<><p role="status">Connecting to direct media…</p><button className="ghost" type="button" onClick={stop}>Cancel connection</button></>:<><p className="small muted">{direct?"Direct Giv’er media delivery":""}</p><button className="ghost" type="button" onClick={stop}>Close player</button></>}
  {notice?<p className="small muted" role="status">{notice}</p>:null}{error?<p className="small error" role="alert">{error}</p>:null}
 </div>;
}
