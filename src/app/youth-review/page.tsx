"use client";
import { useEffect, useState } from "react";
import { useMe } from "@/components/AppFrame";
import { api, ensureCsrf } from "@/lib/client";
type Candidate = {id:string;body:string;digest:string;author:string;approved:boolean;createdAt:string};
export default function YouthReview() {
 const {me}=useMe(); const [rows,setRows]=useState<Candidate[]>([]);
 const [checked,setChecked]=useState<string[]>([]); const [busy,setBusy]=useState<string|null>(null);
 const [error,setError]=useState("");
 const permitted=Boolean(me?.agePolicy?.enabled && (me.isAdmin || me.role==="moderator"));
 async function load(){try {setRows((await api<{posts:Candidate[]}>("/api/youth/review")).posts);setChecked([]);} catch(e){setRows([]);setError((e as Error).message);}}
 useEffect(()=>{if(permitted) void load();},[permitted]);
 async function change(row:Candidate, action:"approve"|"revoke"){
  setError("");setBusy(row.id);
  try {
    await ensureCsrf();
    await api("/api/youth/review",{method:"POST",body:JSON.stringify({id:row.id,digest:row.digest,action,confirmReviewed:checked.includes(row.id)})});
    await load();
  } catch(e){setError((e as Error).message);} finally{setBusy(null);}
 }
 if(!permitted)return <section className="panel">Staff access required.</section>;
 return <section>
   <h1>Youth feed review</h1>
   <p>Review each exact text post for ages 13–17. A different authorized adult staff member must review posts; you cannot approve your own. Approve only if the content is age-appropriate, nonsexual, nonviolent, nonexploitative, and does not encourage unsafe behaviour. Links, contacts, media, replies and quotes are excluded. Approval expires after seven days; a report automatically removes a post pending review.</p>
   <button className="ghost" disabled={busy!==null} onClick={()=>void load()}>Refresh queue</button>
   {error && <p className="error" role="alert">{error}</p>}
   {rows.length===0 && <p>No eligible candidates.</p>}
   {rows.map(row=><article key={row.id} className="panel">
     <p>@{row.author} · {row.approved?"Approved":"Not approved"}</p>
     <p style={{whiteSpace:"pre-wrap"}}>{row.body}</p>
     {!row.approved?<><label><input type="checkbox" checked={checked.includes(row.id)} onChange={e=>setChecked(old=>e.target.checked?[...old,row.id]:old.filter(x=>x!==row.id))}/> I reviewed this exact text and consider it appropriate for ages 13–17.</label>
       <button className="primary" disabled={busy!==null||!checked.includes(row.id)} onClick={()=>void change(row,"approve")}>Approve for youth feed</button></>:<button className="ghost" disabled={busy!==null} onClick={()=>void change(row,"revoke")}>Remove from youth feed</button>}
   </article>)}
 </section>;
}
