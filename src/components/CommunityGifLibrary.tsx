"use client";
import {useEffect,useRef,useState} from "react";
import {api} from "@/lib/client";
import {CommunityGifAttachment,type CommunityGif} from "./CommunityGifAttachment";
type Own=Omit<CommunityGif,"status">&{listed:boolean;credit:boolean;status:"pending"|"approved"|"rejected"};
export function CommunityGifLibrary({initialUploader,onSelect,onProvider,onClose,paused=false}:{initialUploader?:string;onSelect?:(gif:CommunityGif)=>void;onProvider?:()=>void;onClose?:()=>void;paused?:boolean}){
 const [query,setQuery]=useState(""),[uploader,setUploader]=useState(initialUploader??""),[items,setItems]=useState<CommunityGif[]>([]),[mine,setMine]=useState<Own[]>([]),[showMine,setShowMine]=useState(paused),[preview,setPreview]=useState<string|null>(null);
 const [file,setFile]=useState<File|null>(null),[contribute,setContribute]=useState(false),[credit,setCredit]=useState(false),[rights,setRights]=useState(false),[title,setTitle]=useState(""),[tags,setTags]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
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
     const gif:CommunityGif={id:r.id,title:contribute?title:"GIF",uploadedBy:null,status:"pending"};
     setFile(null);setRights(false);setTitle("");setTags("");setContribute(false);setCredit(false);
     if(onSelect)onSelect(gif);else{setMessage("Uploaded and awaiting review. Not searchable until approved.");await updateMine();setShowMine(true);}
   }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 async function remove(id:string,unlist:boolean){
   if(busy||!window.confirm(unlist?"Withdraw this GIF from the community library? Other members’ prior uses will stop showing it.":"Delete this GIF and remove it from all uses?"))return;
   setBusy(true);setPreview(null);
   try{await api("/api/community-gifs/"+encodeURIComponent(id)+(unlist?"?unlist=1":""),{method:"DELETE"});await updateMine();await search();}
   catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 return <div className="stack">
   <div className="spread"><h2>Giv’er community GIFs</h2>{onClose?<button type="button" className="ghost" onClick={onClose}>Close</button>:null}</div>
   {paused?<p className="small muted">Community GIF playback and posting are paused. You can still unlist or delete your own uploads.</p>:<div className="row"><button type="button" className="ghost" aria-pressed={!showMine} onClick={()=>{setShowMine(false);setPreview(null);}}>Community</button><button type="button" className="ghost" aria-pressed={showMine} onClick={()=>{setShowMine(true);setPreview(null);void updateMine();}}>My GIFs</button>{onProvider?<button type="button" className="ghost" onClick={onProvider}>GIPHY</button>:null}</div>}
   {!showMine?<><form className="row" onSubmit={e=>{e.preventDefault();void search();}}><input className="field" aria-label="Search community GIFs" placeholder="Search community GIFs" maxLength={45} value={query} onChange={e=>setQuery(e.target.value)}/><button className="ghost" type="submit">Search</button></form>
   {uploader?<p>GIFs uploaded by @{uploader} <button className="ghost" onClick={()=>{setUploader("");void search(query,"");}}>Show everyone</button></p>:null}
   {loading?<p role="status">Loading GIFs…</p>:items.length===0?<p className="small muted">No community GIFs found. Contribute one of your own.</p>:null}
   <div className="gif-grid">{items.map(gif=><div key={gif.id} className="panel stack"><strong>{gif.title||"GIF"}</strong>
   {gif.uploadedBy?<button className="ghost small" type="button" onClick={()=>{setUploader(gif.uploadedBy!);void search(query,gif.uploadedBy!);}}>Uploaded by @{gif.uploadedBy}</button>:null}
   {preview===gif.id?<CommunityGifAttachment gif={gif} initialPlaying/>:<button className="ghost" type="button" onClick={()=>setPreview(gif.id)}>Preview {gif.title}</button>}
   {onSelect?<button type="button" className="primary" onClick={()=>onSelect(gif)}>Attach {gif.title}</button>:null}</div>)}</div></>:<>
   {mine.length===0?<p className="small muted">No uploads.</p>:mine.map(gif=><div className="panel stack" key={gif.id}><strong>{gif.title||"GIF upload"} · {gif.status}</strong>{paused&&"createdAt" in gif?<span className="small muted">{new Date(String(gif.createdAt)).toLocaleDateString()}</span>:null}
   {!paused&&gif.status!=="rejected"?(preview===gif.id?<CommunityGifAttachment gif={{...gif,status:gif.status==="approved"?"approved":"pending"}} initialPlaying/>:<button className="ghost" onClick={()=>setPreview(gif.id)}>Preview GIF</button>):null}
   {!paused&&onSelect&&gif.status!=="rejected"?<button className="primary" onClick={()=>onSelect({...gif,status:gif.status==="approved"?"approved":"pending"})}>Attach my GIF</button>:null}
   {gif.listed?<button className="ghost" disabled={busy} onClick={()=>void remove(gif.id,true)}>Unlist GIF</button>:null}<button className="danger" disabled={busy} onClick={()=>void remove(gif.id,false)}>Delete GIF</button></div>)}</>}
   {!paused?<details className="panel stack"><summary>Upload your own GIF</summary><p className="small muted">Up to 2 MB, six seconds, 640 × 640. Giv’er removes file metadata and limits animation size. A GIF needs safety review before other members can view it. Private draft uploads are not searched or sent to a provider. Attaching a GIF to a post permits restricted human safety review, including approved-follower posts. Do not upload someone’s personal information, private image or content you do not have permission to share.</p>
    <label>Choose GIF<input type="file" accept="image/gif" aria-label="Choose GIF" onChange={e=>setFile(e.target.files?.[0]??null)}/></label>
    <label><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/> I made this GIF or have permission to share it. If I contribute it, I also have permission for Giv’er members to reuse it.</label>
    <label><input type="checkbox" checked={contribute} onChange={e=>setContribute(e.target.checked)}/> Contribute to the searchable Giv’er community library after review (public accounts only).</label>
    {contribute?<><label>Title<input className="field" maxLength={45} value={title} onChange={e=>setTitle(e.target.value)}/></label><label>Tags (up to five words or short phrases, separated by commas)<input className="field" maxLength={100} value={tags} onChange={e=>setTags(e.target.value)}/></label>
    <label><input type="checkbox" checked={credit} onChange={e=>setCredit(e.target.checked)}/> Show “Uploaded by” my Giv’er handle and let members browse my other credited contributions.</label></>:null}
    <button type="button" className="primary" disabled={busy||!file||!rights||(contribute&&!title.trim())} onClick={()=>void upload()}>{busy?"Uploading…":onSelect?"Upload and attach":"Upload GIF"}</button>
   </details>:null}
   {message?<p className="small muted" role="status">{message}</p>:null}
 </div>;
}
