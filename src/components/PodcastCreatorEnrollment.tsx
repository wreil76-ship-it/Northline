"use client";
import {useEffect,useState} from "react";
import {api,ensureCsrf} from "@/lib/client";

type Creator={accountId:string;handle:string;status:"approved"|"ineligible"};
type Status={creator:Creator|null;cancelledJobs?:number;remoteMediaPurgePending?:boolean};
const endpoint="/api/admin/podcast-creators";
function exactHandle(value:string){const exact=value.trim().replace(/^@/,"");return /^[A-Za-z0-9._]{3,20}$/.test(exact)?exact.toLowerCase():null;}

export function PodcastCreatorEnrollment(){
 const [creator,setCreator]=useState<Creator|null>(null),[loaded,setLoaded]=useState(false),[handle,setHandle]=useState(""),[confirmed,setConfirmed]=useState(false),[revoke,setRevoke]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 async function load(){
  const data=await api<Status>(endpoint,{cache:"no-store"});setCreator(data.creator);setLoaded(true);
 }
 useEffect(()=>{void load().catch(()=>setError("Creator approval status is unavailable."));},[]);
 async function submit(action:"approve"|"revoke"){
  if(busy||!loaded)return;
  const target=exactHandle(handle),accountId=creator?.accountId;
  if(action==="approve"&&(!target||!confirmed||creator)||action==="revoke"&&(!accountId||!revoke))return;
  setBusy(true);setError("");setNotice("");
  try{
   await ensureCsrf();
   const result=await api<Status>(endpoint,{method:"POST",body:JSON.stringify(action==="approve"?{action,handle:target,confirmed:true}:{action,accountId,confirmed:true})});
   setCreator(result.creator);setHandle("");setConfirmed(false);setRevoke(false);
   if(action==="approve")setNotice("Creator upload access approved. This does not grant Admin or Moderator access or enable hosting.");
   else setNotice(result.remoteMediaPurgePending?"Creator upload access revoked. Unfinished uploads were canceled; remote erasure is pending verification. Existing committed recordings are unchanged.":"Creator upload access revoked. Existing committed recordings are unchanged.");
  }catch(e){
   setError((e as Error).message||"Creator approval could not be changed.");
   await load().catch(()=>undefined);
  }finally{setBusy(false);}
 }
 const target=exactHandle(handle);
 return <section className="panel stack" aria-labelledby="podcast-creator-heading">
  <h2 id="podcast-creator-heading">Approved podcast creator</h2>
  <p>Approve one additional existing adult public Giv’er account to create a show and upload original spoken audio. This is upload access only, not an invitation email, account creation, or Admin or Moderator access. A different eligible reviewer must approve each recording.</p>
  <p className="small muted">The existing two-show and twelve-episode pilot limits still apply. Approval does not turn on podcast hosting or increase capacity.</p>
  {error?<p className="error" role="alert">{error}</p>:null}{notice?<p role="status" aria-live="polite">{notice}</p>:null}
  {!loaded?<button type="button" className="ghost" onClick={()=>void load().catch(()=>setError("Creator approval status is unavailable."))}>Refresh approval status</button>:creator?<div className="stack">
   <p><strong>@{creator.handle}</strong> <span className="badge">{creator.status==="approved"?"Approved":"Currently ineligible"}</span></p>
   {creator.status==="ineligible"?<p className="small muted">Uploads are blocked while this account does not meet the eligibility requirements.</p>:null}
   {!revoke?<button type="button" className="danger" disabled={busy} onClick={()=>setRevoke(true)}>Revoke creator access</button>:<>
    <p>Revoke upload access for @{creator.handle}? New and unfinished uploads will stop. Existing committed recordings stay subject to normal review, listing and safety rules; the creator can still unlist or delete their content.</p>
    <button type="button" className="danger" disabled={busy} onClick={()=>void submit("revoke")}>Confirm revoke creator access</button>
    <button type="button" className="ghost" disabled={busy} onClick={()=>setRevoke(false)}>Cancel</button>
   </>}
  </div>:<form className="stack" onSubmit={e=>{e.preventDefault();void submit("approve");}}>
   <label>Existing Giv’er handle<input className="field" required type="text" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="@handle" value={handle} onChange={e=>{setHandle(e.target.value);setConfirmed(false);}}/></label>
   {handle&&!target?<p className="small muted">Enter the exact existing handle, not a display name or email.</p>:null}
   {target?<p className="small muted">Account to approve: @{target}</p>:null}
   <label><input type="checkbox" checked={confirmed} disabled={!target||busy} onChange={e=>setConfirmed(e.target.checked)}/> I approve this existing account for podcast uploads only.</label>
   <button type="submit" className="primary" disabled={busy||!target||!confirmed}>{busy?"Saving…":"Approve creator"}</button>
  </form>}
 </section>;
}
