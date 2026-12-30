"use client";
import {useEffect,useRef,useState} from "react";
import {api} from "@/lib/client";
import {CommunityGifAttachment,type CommunityGif} from "./CommunityGifAttachment";
type Own=Omit<CommunityGif,"status">&{listed:boolean;credit:boolean;reviewQueued:boolean;status:"pending"|"approved"|"rejected"};
export function CommunityGifLibrary({initialUploader,onSelect,onProvider,onClose,paused=false}:{initialUploader?:string;onSelect?:(gif:CommunityGif)=>void;onProvider?:()=>void;onClose?:()=>void;paused?:boolean}){
 const [query,setQuery]=useState(""),[uploader,setUploader]=useState(initialUploader??""),[items,setItems]=useState<CommunityGif[]>([]),[mine,setMine]=useState<Own[]>([]),[showMine,setShowMine]=useState(paused),[preview,setPreview]=useState<string|null>(null);
 const [file,setFile]=useState<File|null>(null),[contribute,setContribute]=useState(false),[credit,setCredit]=useState(false),[rights,setRights]=useState(false),[title,setTitle]=useState(""),[tags,setTags]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 const [submitId,setSubmitId]=useState<string|null>(null),[submitTitle,setSubmitTitle]=useState(""),[submitTags,setSubmitTags]=useState(""),[submitRights,setSubmitRights]=useState(false),[submitCredit,setSubmitCredit]=useState(false);
 const gen=useRef(0);
 async function search(term=query,who=uploader){
   if(paused)return;
   const g=++gen.current;setLoading(true);setPreview(null);setMessage("");
   try{const r=await api<{items:CommunityGif[]}>("/api/community-gifs",{method:"POST",body:JSON.stringify({q:term,uploader:who||null})});if(g===gen.current)setItems(r.items);}
   catch(e){if(g===gen.current){setItems([]);setMessage((e as Error).message);}}
   finally{if(g===gen.current)setLoading(false);}
 }
 async function updateMine(){try{const r=await api<{enabled:boolean;items:Own[]}>("/api/community-gifs");setMine(r.items);}catch(e){setMessage((e as Error).message);}}
 useEffect(()=>{void search("",initialUploader??"");void updateMine();return()=>{gen.current++;};},[initialUploader]);
 async function upload(){
   if(paused||!file||!rights||busy)return;setBusy(true);setMessage("");
   const form=new FormData();form.set("file",file);form.set("rights","true");form.set("contribute",String(contribute));form.set("credit",String(contribute&&credit));form.set("title",contribute?title:"");form.set("tags",JSON.stringify(contribute?tags.split(",").map(x=>x.trim()).filter(Boolean):[]));
   try{
     const r=await api<{id:string;reviewStatus:"pending"}>("/api/community-gifs",{method:"POST",body:form});
     const gif:CommunityGif={id:r.id,title:contribute?title:"GIF",uploadedBy:null,status:"pending",reviewQueued:contribute};
     setFile(null);setRights(false);setTitle("");setTags("");setContribute(false);setCredit(false);
     if(onSelect)onSelect(gif);else{setMessage(contribute?"Submitted for review. Not searchable until approved.":"Saved to My GIFs privately. Submit it to the community library or attach it to a post to request review.");await updateMine();setShowMine(true);}
   }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 function startSubmit(id:string){setSubmitId(id);setSubmitTitle("");setSubmitTags("");setSubmitRights(false);setSubmitCredit(false);setMessage("");}
 async function submitExisting(id:string){
   if(paused||busy||!submitRights||!submitTitle.trim()||submitId!==id)return;
   setBusy(true);setMessage("");
   try{
     await api("/api/community-gifs/"+encodeURIComponent(id),{method:"POST",body:JSON.stringify({contribute:true,rights:submitRights,credit:submitCredit,title:submitTitle,tags:submitTags.split(",").map(x=>x.trim()).filter(Boolean)})});
     setSubmitId(null);setPreview(null);await updateMine();setMessage("Submitted for review. Not searchable until approved.");
   }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 async function remove(id:string,unlist:boolean){
   if(busy||!window.confirm(unlist?"Withdraw this GIF from the community library? Other members’ prior uses will stop showing it.":"Delete this GIF and remove it from all uses?"))return;
   setBusy(true);setPreview(null);setSubmitId(null);
   try{await api("/api/community-gifs/"+encodeURIComponent(id)+(unlist?"?unlist=1":""),{method:"DELETE"});await updateMine();await search();}
   catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 return <div className="stack">
   <div className="spread"><h2>Giv’er community GIFs</h2>{onClose?<button type="button" className="ghost" onClick={onClose}>Close</button>:null}</div>
   {paused?<p className="small muted">Community GIF playback and posting are paused. You can still unlist or delete your own uploads.</p>:<div className="row"><button type="button" className="ghost" aria-pressed={!showMine} onClick={()=>{setShowMine(false);setPreview(null);setSubmitId(null);}}>Community</button><button type="button" className="ghost" aria-pressed={showMine} onClick={()=>{setShowMine(true);setPreview(null);void updateMine();}}>My GIFs</button>{onProvider?<button type="button" className="ghost" onClick={onProvider}>GIPHY</button>:null}</div>}
   {!showMine?<><form className="row" onSubmit={e=>{e.preventDefault();void search();}}><input className="field" aria-label="Search community GIFs" placeholder="Search community GIFs" maxLength={45} value={query} onChange={e=>setQuery(e.target.value)}/><button className="ghost" type="submit">Search</button></form>
   {uploader?<p>GIFs uploaded by @{uploader} <button className="ghost" onClick={()=>{setUploader("");void search(query,"");}}>Show everyone</button></p>:null}
   {loading?<p role="status">Loading GIFs…</p>:items.length===0?<p className="small muted">No community GIFs found. Contribute one of your own.</p>:null}
   <div className="gif-grid">{items.map(gif=><div key={gif.id} className="panel stack"><strong>{gif.title||"GIF"}</strong>
   {gif.uploadedBy?<button className="ghost small" type="button" onClick={()=>{setUploader(gif.uploadedBy!);void search(query,gif.uploadedBy!);}}>Uploaded by @{gif.uploadedBy}</button>:null}
   {preview===gif.id?<CommunityGifAttachment gif={gif} initialPlaying/>:<button className="ghost" type="button" onClick={()=>setPreview(gif.id)}>Preview {gif.title}</button>}
   {onSelect?<button type="button" className="primary" onClick={()=>onSelect(gif)}>Attach {gif.title}</button>:null}</div>)}</div></>:<>
   {mine.length===0?<p className="small muted">No uploads.</p>:mine.map(gif=><div className="panel stack" key={gif.id}><strong>{gif.title||"GIF upload"} · {paused?gif.status:gif.status==="pending"?(gif.reviewQueued?"Awaiting review":"Private draft"):gif.status}</strong>{paused&&"createdAt" in gif?<span className="small muted">{new Date(String(gif.createdAt)).toLocaleDateString()}</span>:null}
   {!paused&&gif.status!=="rejected"?(preview===gif.id?<CommunityGifAttachment gif={{...gif,status:gif.status==="approved"?"approved":"pending"}} initialPlaying/>:<button className="ghost" onClick={()=>setPreview(gif.id)}>Preview GIF</button>):null}
   {!paused&&onSelect&&gif.status!=="rejected"?<button className="primary" onClick={()=>onSelect({...gif,status:gif.status==="approved"?"approved":"pending"})}>Attach my GIF</button>:null}
   {!paused&&gif.status==="pending"&&!gif.listed?<div className="stack">
    {!gif.reviewQueued?<p className="small muted">Only you can see this draft. It has not been sent for review.</p>:<p className="small muted">This GIF is awaiting review for a post. It is not listed in the community library.</p>}
    {submitId===gif.id?<div className="panel stack">
      <p>Submit this GIF for community reuse. Only eligible public accounts may contribute. Nothing becomes searchable until a moderator approves it.</p>
      <label>Title for community GIF<input className="field" maxLength={45} value={submitTitle} onChange={e=>setSubmitTitle(e.target.value)}/></label>
      <label>Tags for community GIF (optional)<input className="field" maxLength={100} value={submitTags} onChange={e=>setSubmitTags(e.target.value)}/></label>
      <label><input type="checkbox" checked={submitRights} onChange={e=>setSubmitRights(e.target.checked)}/> I have permission to contribute this GIF for Giv’er members to reuse.</label>
      <label><input type="checkbox" checked={submitCredit} onChange={e=>setSubmitCredit(e.target.checked)}/> Show “Uploaded by” my Giv’er handle.</label>
      <button type="button" className="primary" disabled={busy||!submitRights||!submitTitle.trim()} onClick={()=>void submitExisting(gif.id)}>Submit for review</button>
      <button type="button" className="ghost" disabled={busy} onClick={()=>setSubmitId(null)}>Cancel</button>
    </div>:<button type="button" className="ghost" disabled={busy} onClick={()=>startSubmit(gif.id)}>Submit to community library</button>}
   </div>:null}
   {gif.listed?<button className="ghost" disabled={busy} onClick={()=>void remove(gif.id,true)}>Unlist GIF</button>:null}<button className="danger" disabled={busy} onClick={()=>void remove(gif.id,false)}>Delete GIF</button></div>)}</>}
   {!paused?<details className="panel stack"><summary>Upload your own GIF</summary><p className="small muted">Up to 4 MiB, eight seconds, 640 × 640 and 64 frames. Giv’er removes file metadata and re-encodes to at most 320 × 320 and 256 KiB. A GIF needs safety review before other members can view it. Saving privately does not submit a GIF for review. Tick the community contribution box to send it for review now, or submit it later from My GIFs. Private drafts are not searched or sent to a provider. Attaching a GIF to a post permits restricted human safety review, including approved-follower posts. Do not upload someone’s personal information, private image or content you do not have permission to share.</p>
    <label>Choose GIF<input type="file" accept="image/gif" aria-label="Choose GIF" onChange={e=>setFile(e.target.files?.[0]??null)}/></label>
    <label><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/> I made this GIF or have permission to share it. If I contribute it, I also have permission for Giv’er members to reuse it.</label>
    <label><input type="checkbox" checked={contribute} onChange={e=>setContribute(e.target.checked)}/> Contribute to the searchable Giv’er community library after review (public accounts only).</label>
    {contribute?<><label>Title<input className="field" maxLength={45} value={title} onChange={e=>setTitle(e.target.value)}/></label><label>Tags (up to five words or short phrases, separated by commas)<input className="field" maxLength={100} value={tags} onChange={e=>setTags(e.target.value)}/></label>
    <label><input type="checkbox" checked={credit} onChange={e=>setCredit(e.target.checked)}/> Show “Uploaded by” my Giv’er handle and let members browse my other credited contributions.</label></>:null}
    <button type="button" className="primary" disabled={busy||!file||!rights||(contribute&&!title.trim())} onClick={()=>void upload()}>{busy?"Uploading…":onSelect?"Upload and attach":contribute?"Submit GIF for review":"Save private GIF"}</button>
   </details>:null}
   {message?<p className="small muted" role="status">{message}</p>:null}
 </div>;
}
