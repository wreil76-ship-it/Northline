"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { PublicContextNote } from "@/lib/context-note-policy";

export function ContextNoteCard({ note }: { note: PublicContextNote }) {
  return <aside className="context-note" data-published-context-note aria-label="Context Note">
    <b>Context Note</b>
    <p>{note.body}</p>
    <a href={note.sourceUrl} target="_blank" rel="noopener noreferrer nofollow ugc">Source: {note.sourceDomain}</a>
    <p className="small muted">Added by a member and reviewed by a moderator.</p>
  </aside>;
}

export function ContextNoteSuggestionForm({ postId, id, expanded, onClose, onSent }: {
  postId: string; id:string; expanded:boolean; onClose:()=>void; onSent:()=>void;
}) {
  const [body, setBody] = useState("");
  const [source, setSource] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const form=useRef<HTMLFormElement>(null);
  useEffect(()=>{
    if(!expanded)return;
    const input=form.current?.querySelector("textarea");
    input?.focus({preventScroll:true});
    const rect=input?.getBoundingClientRect();
    if(rect&&(rect.top>=(window.visualViewport?.height??window.innerHeight)||rect.bottom<=0))input?.scrollIntoView({block:"nearest",behavior:"auto"});
  },[expanded]);

  async function send() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/context-notes", { method: "POST", body: JSON.stringify({ postId, body, sourceUrl: source }) });
      setSent(true);
      onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send this note.");
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <p className="small ok" role="status">Note sent for moderator review. Track it in Safety Center.</p>;
  return expanded ? <form id={id} ref={form} className="context-note stack" aria-label="Suggest a Context Note"
    onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <p className="small muted">Add useful factual context with a public source. Don’t include personal information or speculate about the writer.</p>
      <label>Your note<textarea className="field" required minLength={20} maxLength={500} value={body}
        onChange={(e) => setBody(e.target.value)} disabled={busy} /></label>
      <label>Source link<input className="field" type="url" required maxLength={1000} value={source}
        onChange={(e) => setSource(e.target.value)} placeholder="https://" disabled={busy} /></label>
      {error ? <p className="small error" role="alert">{error}</p> : null}
      <div className="row">
        <button className="primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Send for review"}</button>
        <button className="ghost" type="button" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </form> : null;
}
