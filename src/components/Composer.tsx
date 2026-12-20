"use client";

import { useState } from "react";
import { api } from "@/lib/client";
import type { Post } from "./PostCard";

export function Composer({
  replyToId,
  quote,
  defaultReplyControl,
  onPosted,
}: {
  replyToId?: string;
  quote?: Post | null;
  defaultReplyControl?: string;
  onPosted: (post: Post) => void;
}) {
  const [body, setBody] = useState("");
  const [replyControl, setReplyControl] = useState(defaultReplyControl || "everyone");
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pii, setPii] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    const form = new FormData();
    form.set("file", file);
    const result = await api<{ id: string }>("/api/media", { method: "POST", body: form });
    setMediaId(result.id);
    setPreview(URL.createObjectURL(file));
  }

  async function submit(confirmPii = false) {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ post: Post }>("/api/posts", {
        method: "POST",
        body: JSON.stringify({
          body,
          replyToId,
          quoteOfId: quote?.id,
          replyControl,
          mediaId,
          confirmPii,
        }),
      });
      setBody("");
      setMediaId(null);
      setPreview(null);
      setPii([]);
      onPosted(result.post);
    } catch (err) {
      const failure = err as Error & { piiFlags?: string[] };
      if (failure.piiFlags?.length) setPii(failure.piiFlags);
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="composer">
      {quote ? <div className="quote small">Quoting @{quote.author.handle}: {quote.body.slice(0, 140)}</div> : null}
      <textarea
        value={body}
        maxLength={2000}
        onChange={(e) => setBody(e.target.value)}
        placeholder={replyToId ? "Write a reply" : "What is happening in your part of Canada?"}
      />
      {preview ? (
        <div className="media">
          <img src={preview} alt="Upload preview" />
          <div className="small muted" style={{ padding: "6px 10px" }}>Metadata stripped on upload</div>
        </div>
      ) : null}
      {pii.length > 0 ? (
        <p className="small error">
          This may include personal information ({pii.join(", ")}). Publishing it can put someone at risk.
        </p>
      ) : null}
      {error ? <p className="small error">{error}</p> : null}
      <div className="spread" style={{ marginTop: 10 }}>
        <div className="row">
          <label className="ghost" style={{ padding: "7px 12px", borderRadius: 999, border: "1px solid var(--line)" }}>
            Image
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload(file).catch((err: Error) => setError(err.message));
              }}
            />
          </label>
          <select className="field" style={{ width: "auto" }} value={replyControl} onChange={(e) => setReplyControl(e.target.value)}>
            <option value="everyone">Replies: Everyone</option>
            <option value="following">Replies: People I follow</option>
            <option value="mentioned">Replies: Mentioned only</option>
          </select>
          <span className="small muted">{body.length}/2000</span>
        </div>
        {pii.length > 0 ? (
          <button className="danger" disabled={busy} onClick={() => submit(true)}>
            Post anyway
          </button>
        ) : (
          <button className="primary" disabled={busy} onClick={() => submit(false)}>
            {replyToId ? "Reply" : "Post"}
          </button>
        )}
      </div>
    </div>
  );
}
