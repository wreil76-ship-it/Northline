"use client";
import {useEffect,useState} from "react";
import {api} from "@/lib/client";
type List={phrases:string[];limit:number};
const path="/api/admin/blocked-words";
export function BlockedWordsAdmin(){
  const [list,setList]=useState<List|null>(null),[phrase,setPhrase]=useState(""),[busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(""),[failure,setFailure]=useState("");
  async function reload(){
    setFailure("");setBusy(true);
    try{setList(await api<List>(path));}catch(e){setFailure((e as Error).message);}finally{setBusy(false);}
  }
  useEffect(()=>{void reload();},[]);
  async function change(action:"add"|"remove",value:string){
    setBusy(true);setFailure("");setNotice("");
    try{
      setList(await api<List>(path,{method:"POST",body:JSON.stringify({action,phrase:value})}));
      if(action==="add")setPhrase("");
      setNotice(action==="add"?"Word or phrase added.":"Word or phrase removed.");
    }catch(e){setFailure((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="stack">
    {notice&&<p role="status">{notice}</p>}{failure&&<p role="alert">{failure}</p>}
    {!list?<button type="button" className="ghost" disabled={busy} onClick={()=>void reload()}>{busy?"Loading…":"Retry loading blocked words"}</button>:<>
      <form className="stack" onSubmit={e=>{e.preventDefault();if(!busy&&phrase.trim())void change("add",phrase);}}>
        <label htmlFor="platform-phrase">Word or phrase to block</label>
        <input id="platform-phrase" value={phrase} onChange={e=>setPhrase(e.target.value)} maxLength={160} autoComplete="off" disabled={busy}/>
        <button type="submit" disabled={busy||!phrase.trim()||list.phrases.length>=list.limit}>Add to blocked list</button>
      </form>
      <p className="muted">{list.phrases.length} of {list.limit} words or phrases</p>
      {list.phrases.length===0?<p>No words or phrases are currently blocked by this list.</p>:<ul className="stack" aria-label="Current blocked words and phrases">
        {list.phrases.map(value=><li key={value} className="panel stack"><span style={{overflowWrap:"anywhere"}}>{value}</span><button type="button" className="ghost" disabled={busy} aria-label={"Remove "+value+" from blocked list"} onClick={()=>void change("remove",value)}>Remove</button></li>)}
      </ul>}
      <button type="button" className="ghost" disabled={busy} onClick={()=>void reload()}>Refresh blocked list</button>
    </>}
  </div>;
}
