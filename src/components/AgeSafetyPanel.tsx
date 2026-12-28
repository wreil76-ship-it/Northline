"use client";
import Link from "next/link";
import { useState } from "react";
import { api, ensureCsrf } from "@/lib/client";
import type {AgePolicy} from "@/lib/age-policy";
import { AccountDeletionForm } from "./AccountDeletionForm";
import { RecoveryCodesPanel } from "./RecoveryCodes";
export function AgeSafetyPanel({policy,refresh,logout}:{policy:AgePolicy;refresh:()=>Promise<void>;logout:()=>Promise<void>}) {
  const [eligibility,setEligibility]=useState("");
  const [recoveryPassword,setRecoveryPassword]=useState("");
  const [recoveryCodes,setRecoveryCodes]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function declare(){
    setBusy(true);setError("");
    try{await ensureCsrf();await api("/api/age/declaration",{method:"POST",body:JSON.stringify({eligibility})});await refresh();}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function regenerateCodes() {
    setBusy(true); setError("");
    try {
      await ensureCsrf();
      const result = await api<{recoveryCodes:string[]}>("/api/recovery-codes",{method:"POST",body:JSON.stringify({password:recoveryPassword})});
      setRecoveryCodes(result.recoveryCodes);
    } catch(e) {setError((e as Error).message);}
    finally {setRecoveryPassword("");setBusy(false);}
  }


return <main className="charter" id="main">
  <div className="spread"><h1>Giv’er</h1><button className="ghost" onClick={()=>void logout()}>Sign out</button></div>
  <section className="panel"><h2>{policy.access==="declare"?"Confirm your eligibility":"Account access is restricted"}</h2>
  <p>Giv’er is currently for adults 18 and older. We keep only your self-declared eligibility and date of declaration, not your birth date or identity documents.</p>
  {policy.canRedeclare ? <form onSubmit={e=>{e.preventDefault();void declare();}}>
   <label><input type="radio" name="eligibility" checked={eligibility==="adult"} onChange={()=>setEligibility("adult")}/> I am 18 or older</label>
   <label><input type="radio" name="eligibility" checked={eligibility==="ineligible"} onChange={()=>setEligibility("ineligible")}/> I am under 18</label>
   <p>Choose carefully. To correct an error, contact support.</p><button className="primary" disabled={busy||!eligibility}>Confirm eligibility</button>
  </form>:<p>Account controls remain available. Contact support if you made a mistake or have reached the eligible age.</p>}</section>
    <section className="panel"><h2>Account controls</h2>
      <p><a href="/api/export" download>Download my data</a> · <Link href="/reset-password">Account recovery</Link> · <Link href="/support">Support</Link> · <Link href="/charter">Privacy &amp; Safety Charter</Link></p>
      <h3>Recovery codes</h3>
      <p>Regenerate your codes if you reset your password or lost access to the old ones. This invalidates the old set. Save the new codes privately.</p>
      {recoveryCodes.length ? <RecoveryCodesPanel codes={recoveryCodes} onContinue={()=>setRecoveryCodes([])}/> : <form onSubmit={e=>{e.preventDefault();void regenerateCodes();}}>
        <label>Current password<input className="field" type="password" autoComplete="current-password" value={recoveryPassword} onChange={e=>setRecoveryPassword(e.target.value)}/></label>
        <button className="ghost" disabled={busy || !recoveryPassword}>Regenerate recovery codes</button>
      </form>}
      <AccountDeletionForm onDeleted={refresh}/>
    </section>

{error?<p className="error" role="alert">{error}</p>:null}
</main>;
}