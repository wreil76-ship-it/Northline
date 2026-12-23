"use client";

import { useEffect, useId, useRef, useState } from "react";
import { api } from "@/lib/client";
import { GiphyMedia } from "./GiphyMedia";
import type { GiphyGif } from "@/lib/giphy-client";
import { GifPicker } from "./GifPicker";
import { MentionTextarea } from "./MentionTextarea";
import type { Post } from "./PostCard";
import { MAX_VIDEO_BYTES, VIDEO_ACCEPT } from "@/lib/video-limits";

export function Composer({
  replyToId,
  quote,
  defaultReplyControl,
  onPosted,
  onCancel,
  focusOnMount = false,
  onDraftStateChange,
}: {
  replyToId?: string;
  quote?: Post | null;
  defaultReplyControl?: string;
  onPosted: (post: Post) => void;
  onCancel?: () => void;
  focusOnMount?: boolean;
  onDraftStateChange?: (state: { dirty: boolean; busy: boolean }) => void;
}) {
  const [body, setBody] = useState("");
  const [replyControl, setReplyControl] = useState(defaultReplyControl || "everyone");
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ file: File; video: boolean } | null>(null);
  const [uploading, setUploading] = useState(false);
  const locked = useRef(false);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const [gif, setGif] = useState<GiphyGif | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState("");
  const [pii, setPii] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const mediaHintId = useId();
  useEffect(() => {
    if (focusOnMount) input.current?.focus({ preventScroll: true });
  }, [focusOnMount]);

  const dirty = Boolean(body.trim() || selected || gif);
  useEffect(() => { onDraftStateChange?.({ dirty, busy }); }, [dirty, busy, onDraftStateChange]);

  function cancel() {
    if (locked.current || !onCancel) return;
    if (dirty && !window.confirm(quote ? "Discard this quote?" : "Discard this reply?")) return;
    onCancel();
  }

  function clearMedia() {
    setSelected(null);
    setMediaId(null);
    setPreview(null);
    setGif(null);
  }

  function choose(file: File) {
    const video = file.type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(file.name);
    const limit = video ? MAX_VIDEO_BYTES : 4 * 1024 * 1024;
    if (file.size > limit) {
      setError(video ? "Videos must be 20 MB or smaller." : "Photos must be 4 MB or smaller.");
      return;
    }
    clearMedia();
    setError("");
    setSelected({ file, video });
    setPreview(URL.createObjectURL(file));
  }

  async function upload(file: File, video: boolean) {
    if (video) {
      return api<{ id: string }>("/api/videos", {
        method: "POST", headers: { "content-type": "application/octet-stream" }, body: file,
      });
    }
    const form = new FormData();
    form.set("file", file);
    return api<{ id: string }>("/api/media", { method: "POST", body: form });
  }

  function attachGif(selection: GiphyGif) {
    clearMedia();
    setGif(selection);
    setError("");
    setPickerOpen(false);
  }

  async function submit(confirmPii = false) {
    if (locked.current) return;
    locked.current = true;
    onDraftStateChange?.({ dirty, busy: true });
    setBusy(true);
    setError("");
    try {
      let attachment = mediaId;
      if (selected && !attachment) {
        setUploading(true);
        attachment = (await upload(selected.file, selected.video)).id;
        setMediaId(attachment);
        setUploading(false);
      }
      const result = await api<{ post: Post }>("/api/posts", {
        method: "POST",
        body: JSON.stringify({
          body,
          replyToId,
          quoteOfId: quote?.id,
          replyControl,
          mediaId: attachment,
          giphyId: gif?.id ?? null,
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
      locked.current = false;
      setUploading(false);
      setBusy(false);
    }
  }

  return (
    <div className="composer">
      {quote ? <div className="quote small">Quoting @{quote.author.handle}: {quote.body.slice(0, 140)}</div> : null}
      <MentionTextarea
        input={input}
        label={replyToId ? "Write a reply" : quote ? "Write a quote" : "Write a post"}
        disabled={busy}
        body={body}
        onChange={(value) => {
          setBody(value);
          if (pii.length) { setPii([]); setError(""); }
        }}
        placeholder={replyToId ? "Write a reply" : quote ? "Add your comment" : "What’s the word, eh?"}
      />
      {preview || gif ? (
        <div className="media">
          {gif ? <GiphyMedia key={String(gif.id)} id={String(gif.id)} selected={gif} /> : selected?.video
            ? <video className="post-video" src={preview ?? undefined} controls playsInline preload="metadata" aria-label="Video preview" />
            : <img src={preview ?? undefined} alt="Photo preview" />}
          <div className="spread" style={{ padding: "6px 10px" }}>
            <div className="small muted">{gif ? "GIF attachment" : selected?.video ? "Video • File metadata is removed on upload" : "Photo • File metadata is removed on upload"}</div>
            <button className="ghost" type="button" disabled={busy} onClick={clearMedia}>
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
      {error ? <p className="small error" role="alert">{error}</p> : null}
      {uploading ? <p className="small muted" role="status">{selected?.video ? "Uploading and processing video… Keep this page open." : "Uploading photo…"}</p> : null}
      <label className="composer-file small">
        Add a photo or video
        <input type="file" disabled={busy} accept={`image/jpeg,image/png,image/webp,image/gif,${VIDEO_ACCEPT}`}
          aria-describedby={mediaHintId}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) choose(file);
          }} />
      </label>
      <p className="small muted" id={mediaHintId}>One attachment. Photos up to 4 MB. Videos up to 30 seconds, 20 MB and 1080p.</p>
      <div className="spread composer-actions" style={{ marginTop: 10 }}>
        <div className="row">
          <button
            className="ghost"
            type="button"
            style={{ padding: "7px 12px", borderRadius: 999, border: "1px solid var(--line)" }}
            disabled={busy}
            onClick={() => setPickerOpen(true)}
          >
            GIF
          </button>
          <select disabled={busy} className="field" style={{ width: "auto" }} value={replyControl} onChange={(e) => setReplyControl(e.target.value)}>
            <option value="everyone">Replies: Everyone</option>
            <option value="following">Replies: People I follow</option>
            <option value="mentioned">Replies: Mentioned only</option>
          </select>
          <span className="small muted">{body.length}/2000</span>
        </div>
        <div className="row">
          {onCancel ? <button className="ghost" type="button" disabled={busy} onClick={cancel}>Cancel</button> : null}
          {pii.length > 0 ? (
            <button className="danger" type="button" disabled={busy} onClick={() => submit(true)}>
              Post anyway
            </button>
          ) : (
            <button className="primary" type="button" disabled={busy} onClick={() => submit(false)}>
              {busy ? "Posting…" : replyToId ? "Reply" : quote ? "Post quote" : "Full Send"}
            </button>
          )}
        </div>
      </div>
      {pickerOpen ? (
        <GifPicker
          onClose={() => setPickerOpen(false)}
          onSelect={attachGif}
        />
      ) : null}
    </div>
  );
}
