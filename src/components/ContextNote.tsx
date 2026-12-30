"use client";

import { useId, useState } from "react";
import { api } from "@/lib/client";
import type { PublicContextNote } from "@/lib/context-note-policy";

export function ContextNoteCard({ note }: { note: PublicContextNote }) {
  return <aside className="context-note" aria-label="Context Note">
    <b>Context Note</b>
    <p>{note.body}</p>
    <a href={note.sourceUrl} target="_blank" rel="noopener noreferrer nofollow ugc">Source: {note.sourceDomain}</a>
    <p className="small muted">Added by a member and reviewed by a moderator.</p>
  </aside>;
}

export function SuggestContextNote({ postId }: { postId: string }) {
  const [expanded, setExpanded] = useState(false);
  const [body, setBody] = useState("");
  const [source, setSource] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useId();

  async function send() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/context-notes", { method: "POST", body: JSON.stringify({ postId, body, sourceUrl: source }) });
      setSent(true);
      setExpanded(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send this note.");
    } finally {
      setBusy(false);
    }
  }

  if (sent) return <p className="small ok" role="status">Note sent for moderator review. Track it in Safety Center.</p>;
  return <>
    <button className="post-context-trigger" type="button" aria-label="Suggest a Context Note" title="Suggest a Context Note" aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      onClick={() => setExpanded(!expanded)} disabled={busy}>Context Note</button>
    {expanded ? <form id={id} className="context-note stack" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <p className="small muted">Add useful factual context with a public source. Don’t include personal information or speculate about the writer.</p>
      <label>Your note<textarea className="field" required minLength={20} maxLength={500} value={body}
        onChange={(e) => setBody(e.target.value)} disabled={busy} /></label>
      <label>Source link<input className="field" type="url" required maxLength={1000} value={source}
        onChange={(e) => setSource(e.target.value)} placeholder="https://" disabled={busy} /></label>
      {error ? <p className="small error" role="alert">{error}</p> : null}
      <button className="primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Send for review"}</button>
    </form> : null}
  </>;
}
