"use client";
import {useEffect,useRef,useState} from "react";
import {api} from "@/lib/client";
import {REPORT_CATEGORIES,CHILD_SAFETY_REPORT_WARNING} from "@/lib/report-categories";
import Link from "next/link";
export type CommunityGif={id:string;title:string;tags?:string[];uploadedBy:string|null;width?:number;height?:number;status?:"pending"|"approved";reviewQueued?:boolean};
export function CommunityGifAttachment({gif,postId,report=true,reportOnly=false,initialPlaying=false,onReported}:{gif:CommunityGif;postId?:string;report?:boolean;reportOnly?:boolean;initialPlaying?:boolean;onReported?:()=>void}){
 const [mode,setMode]=useState<"auto"|"manual"|"stopped">(initialPlaying?"manual":"stopped"),[failed,setFailed]=useState(false),[reporting,setReporting]=useState(false),[category,setCategory]=useState("doxxing"),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const src="/api/community-gifs/"+encodeURIComponent(gif.id)+(postId?"?post="+encodeURIComponent(postId):"");
 // An explicit replay must reauthorize even when a browser retains an
 // already-delivered image in memory for this document. Never persist the nonce.
 const [replayNonce,setReplayNonce]=useState("");
 const imgSrc=src+(replayNonce?(postId?"&":"?")+"play="+encodeURIComponent(replayNonce):"");
 const eligible=!!postId&&gif.status==="approved"&&!reportOnly;
 const playing=mode==="manual"||(mode==="auto"&&eligible);
 const media=useRef<HTMLDivElement>(null),attempted=useRef(false),manual=useRef(initialPlaying);
 // Only approved, post-scoped first-party GIFs may start automatically. The
 // existing authenticated endpoint rechecks permission and quotas each time.
 // Don't load the feed, picker, or private drafts wholesale, or re-request
 // animation every time the user scrolls past it.
 useEffect(()=>{
   if(!eligible||!media.current)return;
   const node=media.current,motion=window.matchMedia("(prefers-reduced-motion: reduce)");
   let intersecting=false;
   function start(){
     if(!intersecting||document.visibilityState!=="visible"||motion.matches||attempted.current||manual.current)return;
     attempted.current=true;setMode("auto");
   }
   function onMotion(){if(motion.matches){setMode(current=>current==="auto"?"stopped":current);}else start();}
   function checkPosition(){const bounds=node.getBoundingClientRect();intersecting=bounds.bottom>0&&bounds.right>0&&bounds.top<window.innerHeight&&bounds.left<window.innerWidth;start();}
   const observer=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{intersecting=entries.some(entry=>entry.isIntersecting);start();}):null;
   if(observer)observer.observe(node);else{window.addEventListener("scroll",checkPosition,true);window.addEventListener("resize",checkPosition);checkPosition();}
   document.addEventListener("visibilitychange",start);motion.addEventListener("change",onMotion);
   return()=>{observer?.disconnect();window.removeEventListener("scroll",checkPosition,true);window.removeEventListener("resize",checkPosition);document.removeEventListener("visibilitychange",start);motion.removeEventListener("change",onMotion);};
 },[eligible,src]);
 function stop(){manual.current=true;setMode("stopped");}
 function toggle(){if(playing){stop();return;}manual.current=true;setFailed(false);if(postId)setReplayNonce(crypto.randomUUID());setMode("manual");}

 async function submit(){
   if(busy)return;setBusy(true);setMessage("");
   try{await api("/api/reports",{method:"POST",body:JSON.stringify({targetType:"community_gif",gifId:gif.id,postId,category})});setMessage("GIF reported.");stop();setReporting(false);onReported?.();}
   catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 return <div ref={media} className="media stack" aria-label="Community GIF">
   {!reportOnly?<>{playing?<img src={imgSrc} alt={gif.title||"Community GIF"} onError={()=>{setFailed(true);stop();}} style={{maxWidth:"100%",maxHeight:320,objectFit:"contain"}}/>:null}<button type="button" className={playing&&eligible?"ghost small":"ghost"} style={playing&&eligible?{justifySelf:"start",border:0,minHeight:44,padding:"0 8px"}:undefined} aria-label={playing&&eligible?"Stop animation: "+(gif.title||"Community GIF"):undefined} onClick={toggle}>{playing?(eligible?"Stop animation":"Stop GIF"):"Play GIF"}{(!playing||!eligible)&&gif.title&&gif.title!=="GIF"?": "+gif.title:""}</button></>:null}
   {gif.status==="pending"?<p className="small muted">{gif.reviewQueued===false?"Saved privately. Submit to the community library or attach to a post to request review.":"Awaiting review. Other members cannot see this GIF yet."}</p>:null}
   {gif.uploadedBy?<p className="small muted">Uploaded by <Link href={"/community-gifs?uploader="+encodeURIComponent(gif.uploadedBy)}>@{gif.uploadedBy}</Link></p>:null}
   {failed?<p className="small muted" role="status">GIF no longer available or could not load.</p>:null}
   {report?<button type="button" className="ghost small" onClick={()=>{stop();setReporting(!reporting);}}>Report this GIF</button>:null}
   {reporting?<div className="stack"><label>Report GIF reason<select className="field" value={category} onChange={e=>setCategory(e.target.value)}>{REPORT_CATEGORIES.map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
   {category==="child_safety"?<p className="small muted">{CHILD_SAFETY_REPORT_WARNING} Report this existing GIF only.</p>:null}
   <button className="ghost" disabled={busy} onClick={()=>void submit()}>Submit GIF report</button></div>:null}
   {message?<p role="status" className="small muted">{message}</p>:null}
 </div>;
}
