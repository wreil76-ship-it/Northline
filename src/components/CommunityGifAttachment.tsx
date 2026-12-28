"use client";
import {useState} from "react";
import {api} from "@/lib/client";
import {REPORT_CATEGORIES,CHILD_SAFETY_REPORT_WARNING} from "@/lib/report-categories";
import Link from "next/link";
export type CommunityGif={id:string;title:string;tags?:string[];uploadedBy:string|null;width?:number;height?:number;status?:"pending"|"approved";reviewQueued?:boolean};
export function CommunityGifAttachment({gif,postId,report=true,reportOnly=false,initialPlaying=false,onReported}:{gif:CommunityGif;postId?:string;report?:boolean;reportOnly?:boolean;initialPlaying?:boolean;onReported?:()=>void}){
 const [playing,setPlaying]=useState(initialPlaying),[failed,setFailed]=useState(false),[reporting,setReporting]=useState(false),[category,setCategory]=useState("doxxing"),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const src="/api/community-gifs/"+encodeURIComponent(gif.id)+(postId?"?post="+encodeURIComponent(postId):"");
 async function submit(){
   if(busy)return;setBusy(true);setMessage("");
   try{await api("/api/reports",{method:"POST",body:JSON.stringify({targetType:"community_gif",gifId:gif.id,postId,category})});setMessage("GIF reported.");setPlaying(false);setReporting(false);onReported?.();}
   catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 return <div className="media stack" aria-label="Community GIF">
   {!reportOnly?(playing?<><img src={src} alt={gif.title||"Community GIF"} onError={()=>{setFailed(true);setPlaying(false);}} style={{maxWidth:"100%",maxHeight:320,objectFit:"contain"}}/><button type="button" className="ghost" onClick={()=>setPlaying(false)}>Stop GIF</button></>:<button type="button" className="ghost" onClick={()=>{setFailed(false);setPlaying(true);}}>Play GIF{gif.title&&gif.title!=="GIF"?": "+gif.title:""}</button>):null}
   {gif.status==="pending"?<p className="small muted">{gif.reviewQueued===false?"Saved privately. Submit to the community library or attach to a post to request review.":"Awaiting review. Other members cannot see this GIF yet."}</p>:null}
   {gif.uploadedBy?<p className="small muted">Uploaded by <Link href={"/community-gifs?uploader="+encodeURIComponent(gif.uploadedBy)}>@{gif.uploadedBy}</Link></p>:null}
   {failed?<p className="small muted" role="status">GIF no longer available or could not load.</p>:null}
   {report?<button type="button" className="ghost small" onClick={()=>{setPlaying(false);setReporting(!reporting);}}>Report this GIF</button>:null}
   {reporting?<div className="stack"><label>Report GIF reason<select className="field" value={category} onChange={e=>setCategory(e.target.value)}>{REPORT_CATEGORIES.map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
   {category==="child_safety"?<p className="small muted">{CHILD_SAFETY_REPORT_WARNING} Report this existing GIF only.</p>:null}
   <button className="ghost" disabled={busy} onClick={()=>void submit()}>Submit GIF report</button></div>:null}
   {message?<p role="status" className="small muted">{message}</p>:null}
 </div>;
}
