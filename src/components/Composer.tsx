"use client";

import { useState } from "react";
import { api } from "@/lib/client";
import { GifPicker } from "./GifPicker";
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
  const [previewNote, setPreviewNote] = useState("Metadata stripped on upload");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState("");
  const [pii, setPii] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  function clearMedia() {
    if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
    setMediaId(null);
    setPreview(null);
    setPreviewNote("Metadata stripped on upload");
  }

  async function upload(file: File) {
    const form = new FormData();
    form.set("file", file);
    const result = await api<{ id: string }>("/api/media", { method: "POST", body: form });
    if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
    setMediaId(result.id);
    setPreview(URL.createObjectURL(file));
    setPreviewNote("Metadata stripped on upload");
  }

  async function attachGif(id: string) {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ id: string }>("/api/giphy/attach", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
      setMediaId(result.id);
      setPreview(`/api/media/${result.id}`);
      setPreviewNote("GIF saved on Giv'er");
      setPickerOpen(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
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
      clearMedia();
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
        placeholder={replyToId ? "Write a reply" : "What is happening where you are?"}
      />
      {preview ? (
        <div className="media">
          <img src={preview} alt="Upload preview" />
          <div className="spread" style={{ padding: "6px 10px" }}>
            <div className="small muted">{previewNote}</div>
            <button className="ghost" type="button" onClick={clearMedia}>
              Remove
            </button>
          </div>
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
          <button
            className="ghost"
            type="button"
            style={{ padding: "7px 12px", borderRadius: 999, border: "1px solid var(--line)" }}
            onClick={() => setPickerOpen(true)}
          >
            GIF
          </button>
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
      {pickerOpen ? (
        <GifPicker
          onClose={() => setPickerOpen(false)}
          onSelect={(gif) => {
            attachGif(gif.id).catch((err: Error) => setError(err.message));
          }}
        />
      ) : null}
    </div>
  );
}
