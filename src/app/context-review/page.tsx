"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { normalizeContextSource } from "@/lib/context-note-policy";

type ReviewNote = {
  id: string; body: string; source_url: string; post_id: string; post_body: string; post_handle: string;
  conflict: boolean; status: "pending" | "published";
};

export default function ContextReviewPage() {
  const { me } = useMe();
  const canReview = Boolean(me?.isAdmin || me?.role === "moderator");
  const [status, setStatus] = useState<"pending" | "published">("pending");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [items, setItems] = useState<ReviewNote[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!canReview) return;
    let active = true;
    setItems(null);
    api<{ notes: ReviewNote[]; hasMore: boolean }>(`/api/context-notes/review?status=${status}&page=${page}`).then(
      ({ notes, hasMore }) => { if (active) { setItems(notes); setHasMore(hasMore); } },
      (err: Error) => { if (active) { setError(err.message); setItems([]); } },
    );
    return () => { active = false; };
  }, [canReview, status, page]);

  async function act(id: string, action: "publish" | "decline" | "withdraw") {
    if (busy) return;
    if (action === "publish" && !window.confirm("Publish this note under the post for everyone who can see it?")) return;
    setBusy(id);
    setError("");
    setMessage("");
    try {
      await api("/api/context-notes/review", { method: "POST", body: JSON.stringify({ id, action }) });
      setItems((prev) => prev?.filter((note) => note.id !== id) ?? []);
      setMessage(action === "publish" ? "Note published." : action === "withdraw" ? "Note withdrawn." : "Note declined.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  if (!me) return null;
  if (!canReview) return <div className="empty">Moderator access required.</div>;
  return <>
    <div className="topbar"><h1>Context Notes review</h1></div>
    {me.role === "moderator" ? <nav className="panel row" aria-label="Moderator tools">
      <Link href="/moderation" className="ghost">Reports</Link>
      <Link href="/context-review" aria-current="page" className="ghost">Context reviews</Link>
    </nav> : null}
    <div className="panel stack">
      <p>Check that the source supports the note, that it adds useful factual context, and that it avoids private information or personal attacks.</p>
      <div className="chips">
        <button aria-pressed={status === "pending"} className={status === "pending" ? "active" : ""} disabled={!!busy}
          onClick={() => { setStatus("pending"); setPage(1); setError(""); }}>Pending</button>
        <button aria-pressed={status === "published"} className={status === "published" ? "active" : ""} disabled={!!busy}
          onClick={() => { setStatus("published"); setPage(1); setError(""); }}>Published</button>
      </div>
    </div>
    {error ? <p className="panel error" role="alert">{error}</p> : null}
    {message ? <p className="panel ok" role="status">{message}</p> : null}
    {!items ? <div className="empty">Loading notes…</div> : items.length === 0 ? <div className="empty">No notes here yet.</div> : null}
    {items?.map((item) => {
      const source = normalizeContextSource(item.source_url);
      return <section className="panel stack" key={item.id}>
        <Link href={`/p/${item.post_id}`}>Original post by @{item.post_handle}</Link>
        <blockquote className="quote">{item.post_body || "Media post"}</blockquote>
        <div className="context-note">
          <b>Context Note</b>
          <p>{item.body}</p>
          {source ? <a href={source.url} target="_blank" rel="noopener noreferrer nofollow ugc">Check source: {source.domain}</a> : null}
        </div>
        {item.conflict ? <p className="small muted">Another moderator must review this note.</p> : (
          <div className="row">
            {item.status === "pending" ? <>
              <button className="primary" disabled={!!busy || !source} onClick={() => act(item.id, "publish")}>Publish note</button>
              <button className="ghost" disabled={!!busy} onClick={() => act(item.id, "decline")}>Decline</button>
            </> : <button className="danger" disabled={!!busy} onClick={() => act(item.id, "withdraw")}>Withdraw note</button>}
          </div>
        )}
      </section>;
    })}
    {(page > 1 || hasMore) ? <nav className="panel row" aria-label="Review queue pages">
      <button type="button" className="ghost" disabled={page === 1 || !!busy || !items} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page}</span>
      <button type="button" className="ghost" disabled={!hasMore || !!busy || !items} onClick={() => setPage(page + 1)}>Next</button>
    </nav> : null}
  </>;
}
