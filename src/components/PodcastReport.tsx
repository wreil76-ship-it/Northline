"use client";
import {useState} from "react";
import {api} from "@/lib/client";
import {REPORT_CATEGORIES,CHILD_SAFETY_REPORT_WARNING} from "@/lib/report-categories";
export function PodcastReport({id,onReported}:{id:string;onReported?:()=>void}){
 const [open,setOpen]=useState(false),[category,setCategory]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 async function report(){setBusy(true);setNotice("");try{await api("/api/reports",{method:"POST",body:JSON.stringify({targetType:"podcast_episode",episodeId:id,category})});setOpen(false);setNotice("Recording reported.");onReported?.();}catch(e){setNotice((e as Error).message);}finally{setBusy(false);}}
 return <div className="stack">{open?<><label>Report category<select className="field" value={category} onChange={e=>setCategory(e.target.value)}><option value="">Choose a category</option>{REPORT_CATEGORIES.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>{category==="child_safety"?<p className="small">{CHILD_SAFETY_REPORT_WARNING} Do not download or forward the recording.</p>:null}<div className="row"><button className="danger" disabled={busy||!category} onClick={()=>void report()}>Submit report</button><button className="ghost" disabled={busy} onClick={()=>setOpen(false)}>Cancel</button></div></>:<button className="ghost" onClick={()=>{setOpen(true);setCategory("");setNotice("");}}>Report recording</button>}{notice?<p role="status" className="small">{notice}</p>:null}</div>;
}
