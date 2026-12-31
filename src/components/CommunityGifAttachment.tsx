"use client";
import {useEffect,useRef,useState} from "react";
import {api} from "@/lib/client";
import {REPORT_CATEGORIES,CHILD_SAFETY_REPORT_WARNING} from "@/lib/report-categories";
import Link from "next/link";
export type CommunityGif={id:string;title:string;tags?:string[];uploadedBy:string|null;width?:number;height?:number;status?:"pending"|"approved";reviewQueued?:boolean;kind?:"meme"};
export function CommunityGifAttachment({gif,postId,report=true,reportOnly=false,initialPlaying=false,browse=false,onReported}:{gif:CommunityGif;postId?:string;report?:boolean;reportOnly?:boolean;initialPlaying?:boolean;browse?:boolean;onReported?:()=>void}){
 const [mode,setMode]=useState<"auto"|"manual"|"stopped">(initialPlaying?"manual":"stopped"),[failed,setFailed]=useState(false),[reporting,setReporting]=useState(false),[category,setCategory]=useState("doxxing"),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const meme=gif.kind==="meme",label=meme?"Meme":"GIF";
 const [still,setStill]=useState(false);
 const params=new URLSearchParams();if(browse)params.set("browse","1");if(postId)params.set("post",postId);if(meme)params.set("kind","meme");
 const query=params.toString();const src="/api/community-gifs/"+encodeURIComponent(gif.id)+(query?"?"+query:"");
 // An explicit replay must reauthorize even when a browser retains an
 // already-delivered image in memory for this document. Never persist the nonce.
 const [replayNonce,setReplayNonce]=useState("");
 const imgSrc=src+(browse&&!meme&&still?(query?"&":"?")+"still=1":"")+(replayNonce?(query?"&":"?")+"play="+encodeURIComponent(replayNonce):"");
 const eligible=(!!postId||browse)&&gif.status==="approved"&&!reportOnly;
 const playing=mode==="manual"||(mode==="auto"&&eligible);
 const media=useRef<HTMLDivElement>(null),attempted=useRef(false),manual=useRef(initialPlaying);
 // Only approved, first-party GIFs scoped to a post or public browse may start automatically. The
 // existing authenticated endpoint rechecks permission and quotas each time.
 // Don't load the feed, picker, or private drafts wholesale, or re-request
 // animation every time the user scrolls past it.
 useEffect(()=>{
   if(!eligible||!media.current)return;
   const node=media.current,motion=window.matchMedia("(prefers-reduced-motion: reduce)");
   let intersecting=false;
   // IntersectionObserver callbacks are asynchronous. A visibility event can
   // arrive before its cached intersection reflects a scroll/resize, including
   // clipping inside the picker. Recheck current geometry before admitting bytes.
   function visibleGeometry(){
     const bounds=node.getBoundingClientRect();
     let left=Math.max(0,bounds.left),top=Math.max(0,bounds.top),right=Math.min(window.innerWidth,bounds.right),bottom=Math.min(window.innerHeight,bounds.bottom);
     // The picker is a fixed viewport overlay; its enclosing feed ancestors
     // do not clip the dialog. Its own scrolling surface does.
     const picker=node.closest(".gif-picker");
     for(let parent=node.parentElement;parent&&right>left&&bottom>top;parent=parent.parentElement){
       const style=getComputedStyle(parent),clipX=/^(hidden|clip|scroll|auto)$/.test(style.overflowX),clipY=/^(hidden|clip|scroll|auto)$/.test(style.overflowY);
       if(clipX||clipY){
         const rect=parent.getBoundingClientRect(),x=rect.left+parent.clientLeft,y=rect.top+parent.clientTop;
         if(clipX){left=Math.max(left,x);right=Math.min(right,x+parent.clientWidth);}
         if(clipY){top=Math.max(top,y);bottom=Math.min(bottom,y+parent.clientHeight);}
       }
       if(parent===picker)break;
     }
     return right>left&&bottom>top;
   }
   function start(){
     if(!intersecting||document.visibilityState!=="visible"||(!browse&&!meme&&motion.matches)||attempted.current||manual.current||!visibleGeometry())return;
     attempted.current=true;if(browse&&!meme&&motion.matches)setStill(true);setMode("auto");
   }
   function onMotion(){if(!meme&&motion.matches){if(browse){setStill(true);start();}else setMode(current=>current==="auto"?"stopped":current);}else start();}
   function checkPosition(){intersecting=visibleGeometry();start();}
   const observer=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{intersecting=entries.some(entry=>entry.isIntersecting);start();}):null;
   if(observer)observer.observe(node);else{window.addEventListener("scroll",checkPosition,true);window.addEventListener("resize",checkPosition);checkPosition();}
   document.addEventListener("visibilitychange",start);motion.addEventListener("change",onMotion);
   return()=>{observer?.disconnect();window.removeEventListener("scroll",checkPosition,true);window.removeEventListener("resize",checkPosition);document.removeEventListener("visibilitychange",start);motion.removeEventListener("change",onMotion);};
 },[eligible,src,meme,browse]);
 function stop(){manual.current=true;setMode("stopped");}
 function toggle(){if(playing){if(browse){setStill(true);return;}stop();return;}manual.current=true;setFailed(false);if(postId)setReplayNonce(crypto.randomUUID());setMode("manual");}

 async function submit(){
   if(busy)return;setBusy(true);setMessage("");
   try{await api("/api/reports",{method:"POST",body:JSON.stringify({targetType:"community_gif",gifId:gif.id,...(meme?{kind:"meme"}:{}),postId,category})});setMessage(label+" reported.");stop();setReporting(false);onReported?.();}
   catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 return <div ref={media} className="media stack" style={browse?{minHeight:120}:undefined} aria-label={"Community "+label}>
   {!reportOnly?<>{playing?<img src={imgSrc} alt={gif.title||"Community "+label} onError={()=>{setFailed(true);stop();}} style={{maxWidth:"100%",maxHeight:meme?640:320,objectFit:"contain"}}/>:null}{(browse&&(!playing||meme||still))||(meme&&playing)?null:<button type="button" className={playing&&eligible?"ghost small":"ghost"} style={playing&&eligible?{justifySelf:"start",border:0,minHeight:44,padding:"0 8px"}:undefined} aria-label={playing&&eligible?"Stop animation: "+(gif.title||"Community GIF"):undefined} onClick={toggle}>{playing?(eligible?"Stop animation":"Stop GIF"):meme?"Show meme":"Play GIF"}{(!playing||!eligible)&&gif.title&&gif.title!==label?": "+gif.title:""}</button>}</>:null}
   {gif.status==="pending"?<p className="small muted">{gif.reviewQueued===false?"Saved privately. Submit to the community library or attach to a post to request review.":"Awaiting review. Other members cannot see this "+label+" yet."}</p>:null}
   {!browse&&gif.uploadedBy?<p className="small muted">Uploaded by <Link href={"/community-gifs?uploader="+encodeURIComponent(gif.uploadedBy)+(meme?"&kind=meme":"")}>@{gif.uploadedBy}</Link></p>:null}
   {failed?<p className="small muted" role="status">{label} no longer available or could not load.{browse?" Playback capacity may have been reached. Try again later.":""}</p>:null}
   {report?<button type="button" className="ghost small" onClick={()=>{stop();setReporting(!reporting);}}>Report this {label}</button>:null}
   {reporting?<div className="stack"><label>Report {label} reason<select className="field" value={category} onChange={e=>setCategory(e.target.value)}>{REPORT_CATEGORIES.map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
   {category==="child_safety"?<p className="small muted">{CHILD_SAFETY_REPORT_WARNING} Report this existing {label} only.</p>:null}
   <button className="ghost" disabled={busy} onClick={()=>void submit()}>Submit {label} report</button></div>:null}
   {message?<p role="status" className="small muted">{message}</p>:null}
 </div>;
}
