"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useMe } from "@/components/AppFrame";

type InviteSummary = { link: string | null; membersJoined: number };

export default function InvitesPage() {
  const { me } = useMe();
  if (!me) return null;
  return <MyInvites key={me.id}/>;
}

function MyInvites() {
  const [summary,setSummary] = useState<InviteSummary|null>(null);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [revision,setRevision] = useState(0);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api<InviteSummary>("/api/invites",{signal:controller.signal,cache:"no-store"})
      .then(value => { if (!controller.signal.aborted) setSummary(value); })
      .catch(err => { if (!controller.signal.aborted) setError((err as Error).message); });
    return () => controller.abort();
  },[revision]);

  async function generate() {
    if (busy) return;
    setBusy(true);setError("");setNotice("");
    try {
      setSummary(await api<InviteSummary>("/api/invites",{method:"POST"}));
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function copy() {
    if (!summary?.link) return;
    setNotice("");
    try {
      await navigator.clipboard.writeText(summary.link);
      setNotice("Invite link copied.");
    } catch {
      field.current?.focus();field.current?.select();
      setNotice("Select and copy your invite link using your device’s Copy command.");
    }
  }

  return <>
    <div className="topbar"><h1>Invite friends</h1></div>
    <section className="panel">
      <h2>Your personal invite link</h2>
      <p className="muted">Share your link with friends who aren’t Giv’er members yet. If they choose to credit your invite during signup, it counts here.</p>
      {summary ? <>
        <div className="spread"><strong>Members joined</strong><strong aria-label="Members joined">{summary.membersJoined}</strong></div>
        {summary.link ? <>
          <label htmlFor="my-invite-link" className="small muted">Your invite link</label>
          <input ref={field} id="my-invite-link" className="field" value={summary.link} readOnly onFocus={event=>event.currentTarget.select()}/>
          <button className="primary" type="button" onClick={()=>void copy()}>Copy invite link</button>
        </> : <button className="primary" type="button" disabled={busy} onClick={()=>void generate()}>{busy?"Creating…":"Create invite link"}</button>}
        <p className="small muted">Only you can see this count. Members’ names are not shared. Suspended, deleted or ineligible accounts do not count. There are no paid rewards.</p>
        <button className="ghost" type="button" disabled={busy} onClick={()=>setRevision(value=>value+1)}>Refresh count</button>
      </> : !error ? <p role="status">Loading your invites…</p> : <button className="ghost" type="button" onClick={()=>setRevision(value=>value+1)}>Try again</button>}
      {notice ? <p role="status" className="ok">{notice}</p> : null}
      {error ? <p role="alert" className="error">{error}</p> : null}
    </section>
  </>;
}
