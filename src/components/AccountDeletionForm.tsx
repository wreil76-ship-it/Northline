"use client";

import { useState } from "react";
import Link from "next/link";
import { api, ensureCsrf } from "@/lib/client";

export function AccountDeletionForm({ onDeleted }: { onDeleted: () => void | Promise<void> }) {
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remotePending,setRemotePending]=useState(false);

  function clear() { setPassword(""); setConfirmed(false); }

  async function removeAccount() {
    if (busy || !password || !confirmed) return;
    setBusy(true);
    setError("");
    try {
      await ensureCsrf();
      const result=await api<{ok:true;remoteMediaPurgePending?:boolean}>("/api/account", { method: "DELETE", body: JSON.stringify({ password, confirmed: true }) });
      if(result.remoteMediaPurgePending)setRemotePending(true);
      else await onDeleted();
    } catch (err) { setError((err as Error).message); }
    finally { clear(); setBusy(false); }
  }

  if(remotePending)return <div className="stack"><p role="status">Your account has been deleted and access to its recordings has been removed. Physical removal of remote recording storage is pending. The authorized deletion remains queued; you do not need to repeat this request.</p><button type="button" className="ghost" onClick={()=>void onDeleted()}>Continue</button></div>;
  return <form className="stack" aria-label="Delete my account" onSubmit={e => { e.preventDefault(); void removeAccount(); }}>
    <p>Enter your current account password to permanently delete your account. This cannot be undone.</p>
    <label>Account deletion password
      <input className="field" type="password" name="account-deletion-password" autoComplete="current-password" value={password} maxLength={128} onChange={e => setPassword(e.target.value)} required disabled={busy}/>
    </label>
    <label className="row"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} required disabled={busy}/> I understand this permanently deletes my account.</label>
    <p className="small muted"><Link href="/reset-password">Forgot your password?</Link> · <Link href="/support">Account deletion support</Link></p>
    <div className="row">
      <button className="danger" type="submit" disabled={busy || !password || !confirmed}>Delete my account</button>
      <button className="ghost" type="button" disabled={busy} onClick={() => { clear(); setError(""); }}>Cancel</button>
    </div>
    {error ? <p className="error" role="alert">{error}</p> : null}
  </form>;
}
