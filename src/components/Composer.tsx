"use client";

import { useEffect, useId, useRef, useState } from "react";
import styles from "./HomeFeed.module.css";
import attachmentStyles from "./ComposerAttachments.module.css";
import { api } from "@/lib/client";
import {CommunityGifAttachment,type CommunityGif} from "./CommunityGifAttachment";
import { GiphyMedia } from "./GiphyMedia";
import type { GiphyGif } from "@/lib/giphy-client";
import { GifPicker } from "./GifPicker";
import { isGifHeader } from "@/lib/gif-header";
import { MentionTextarea } from "./MentionTextarea";
import type { Post } from "./PostCard";
import { MAX_VIDEO_BYTES, MAX_VIDEO_DURATION, MAX_VIDEO_MIB, VIDEO_ACCEPT, VIDEO_TOO_LONG, VIDEO_TOO_LARGE, VIDEO_UPLOAD_DEADLINE_MS, VIDEO_PROCESS_DEADLINE_MS, videoDurationTooLong } from "@/lib/video-limits";
import {protectPublicLinks,PUBLIC_LINK_WARNING} from "@/lib/public-link-privacy";
import {findPrivateShare,validConvertedUrl,CONVERSION_CONSENT,CONVERSION_FAILURE} from "@/lib/share-conversion";

export function Composer({
  replyToId,
  cabinId,
  quote,
  defaultReplyControl,
  onPosted,
  onCancel,
  focusOnMount = false,
  compact = false,
  onDraftStateChange,
}: {
  replyToId?: string;
  cabinId?: string;
  quote?: Post | null;
  defaultReplyControl?: string;
  onPosted: (post: Post) => void;
  onCancel?: () => void;
  focusOnMount?: boolean;
  compact?: boolean;
  onDraftStateChange?: (state: { dirty: boolean; busy: boolean }) => void;
}) {
  const [body, setBody] = useState("");
  const [expanded, setExpanded] = useState(!compact);
  const [replyControl, setReplyControl] = useState(defaultReplyControl || "everyone");
  const [selected, setSelected] = useState<{ file: File; video: boolean; preview: string; uploadedId?: string; duration?: number }[]>([]);
  const previewURLs = useRef(new Set<string>());
  const [uploading, setUploading] = useState(false);
  const locked = useRef(false);
  useEffect(() => () => { for (const url of previewURLs.current) URL.revokeObjectURL(url); previewURLs.current.clear(); }, []);
  const [gif, setGif] = useState<GiphyGif | null>(null);
  const [communityGif,setCommunityGif]=useState<CommunityGif|null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [rawGif,setRawGif]=useState<{file:File;rights:boolean;uploadedId?:string}|null>(null);
  const [choosing,setChoosing]=useState(false);
  const [error, setError] = useState("");
  const [pii, setPii] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const mediaHintId = useId();
  const compactActionsId = useId();
  useEffect(() => {
    if (focusOnMount) input.current?.focus({ preventScroll: true });
  }, [focusOnMount]);

  const blockedLink=protectPublicLinks(body).blocked;
  const convertible=blockedLink?findPrivateShare(body):null;
  const [converting,setConverting]=useState(false);
  const [conversionStatus,setConversionStatus]=useState("");
  async function convertShare(){
    if(!convertible||locked.current)return;
    locked.current=true;setConverting(true);setError("");setConversionStatus("");
    try{
      const result=await api<{url:string|null}>("/api/share/convert",{method:"POST",body:JSON.stringify({url:convertible.url,consent:true})});
      const url=result.url?validConvertedUrl(result.url,convertible.provider):null;
      if(!url){setError(CONVERSION_FAILURE);return;}
      // Replace only the exact consenting draft segment; do not overwrite edits.
      setBody(current=>current.slice(convertible.index,convertible.index+convertible.raw.length)===convertible.raw?current.slice(0,convertible.index)+url+current.slice(convertible.index+convertible.raw.length):current);
      setPii([]);setConversionStatus("Direct public link ready. Review it before posting.");
    }catch{setError(CONVERSION_FAILURE);}finally{locked.current=false;setConverting(false);}
  }
  const durationError = selected.some(item => item.video && videoDurationTooLong(item.duration ?? NaN)) ? VIDEO_TOO_LONG : "";
  const dirty = Boolean(body.trim() || selected.length || gif || communityGif || rawGif);
  const fileDisabled = busy || choosing || Boolean(rawGif) || selected.length >= 4 || Boolean(gif) || Boolean(communityGif) || Boolean(selected[0]?.video);
  useEffect(() => { onDraftStateChange?.({ dirty, busy: busy||converting||choosing }); }, [dirty, busy, converting, choosing, onDraftStateChange]);

  function cancel() {
    if (locked.current || !onCancel) return;
    if (dirty && !window.confirm(quote ? "Discard this quote?" : "Discard this reply?")) return;
    onCancel();
  }

  function clearMedia() {
    for (const url of previewURLs.current) URL.revokeObjectURL(url);
    previewURLs.current.clear();
    setSelected([]);
    setGif(null);setCommunityGif(null);setRawGif(null);
  }

  function removePhoto(preview: string) {
    URL.revokeObjectURL(preview);
    previewURLs.current.delete(preview);
    setSelected(items => items.filter(item => item.preview !== preview));
  }

  async function choose(files: File[]) {
    if (!files.length || locked.current) return;
    locked.current=true;setChoosing(true);
    try {
    // Read only the six-byte signature, even if the browser supplies the wrong MIME.
    // Never render unvalidated animation directly in the browser.
    const animated=await Promise.all(files.map(async file => file.type.toLowerCase()==="image/gif" || /\.gif$/i.test(file.name) || isGifHeader(new Uint8Array(await file.slice(0,6).arrayBuffer()))));
    if(animated.some(Boolean)){
      if(files.length!==1||selected.length||gif||communityGif||rawGif){setError("Choose one GIF with no other attachments. Remove the existing attachment first.");return;}
      if(files[0].size>4*1024*1024){setError("GIFs must be 4 MiB or smaller.");return;}
      setRawGif({file:files[0],rights:false});setError("");return;
    }
    const next = files.map(file => ({file, video: file.type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(file.name)}));
    if (gif || communityGif || (next.some(item => item.video) && (selected.length > 0 || next.length !== 1)) || selected.some(item => item.video)) {
      setError("Choose up to four photos, or one video or GIF. Remove the existing attachment first.");
      return;
    }
    if (selected.length + next.length > 4) { setError("You can attach up to four photos."); return; }
    for (const {file,video} of next) {
      if (file.size > (video ? MAX_VIDEO_BYTES : 4 * 1024 * 1024)) {
        setError(video ? VIDEO_TOO_LARGE : "Each photo must be 4 MB or smaller.");
        return;
      }
    }
    setError("");
    const previews = next.map(item => {
      const preview = URL.createObjectURL(item.file);
      previewURLs.current.add(preview);
      return {...item,preview};
    });
    setSelected(items => [...items,...previews]);
    }catch{setError("That attachment could not be read. Choose it again.");}finally{locked.current=false;setChoosing(false);}
  }

  async function upload(file: File, video: boolean) {
    if (video) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), VIDEO_UPLOAD_DEADLINE_MS + VIDEO_PROCESS_DEADLINE_MS + 25_000);
      try {
        return await api<{ id: string }>("/api/videos", {
          method: "POST", headers: { "content-type": "application/octet-stream" }, body: file, signal: controller.signal,
        });
      } catch (err) {
        if (controller.signal.aborted) throw new Error("Video upload timed out. Your draft is still here; try again on a faster connection.");
        throw err;
      } finally { clearTimeout(timer); }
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

  function attachCommunityGif(selection:CommunityGif){clearMedia();setCommunityGif(selection);setError("");setPickerOpen(false);}

  async function submit(confirmPii = false) {
    if (locked.current) return;
    if(durationError){setError(durationError);return;}
    if(rawGif&&!rawGif.rights){setError("Confirm that you have permission to share this GIF.");return;}
    if(blockedLink){setError(PUBLIC_LINK_WARNING);return;}
    locked.current = true;
    onDraftStateChange?.({ dirty, busy: true });
    setBusy(true);
    setError("");
    try {
      const ids: string[] = [];
      let rawGifId=rawGif?.uploadedId;
      if(rawGif&&!rawGifId){
        setUploading(true);
        const form=new FormData();form.set("file",rawGif.file);form.set("kind","gif");form.set("rights","true");form.set("contribute","false");form.set("credit","false");
        const uploaded=await api<{id:string}>("/api/community-gifs",{method:"POST",body:form});
        rawGifId=uploaded.id;setRawGif(current=>current?{...current,uploadedId:uploaded.id}:null);
        setUploading(false);
      }
      if (selected.length) {
        setUploading(true);
        for (const item of selected) {
          const id = item.uploadedId ?? (await upload(item.file,item.video)).id;
          ids.push(id);
          setSelected(items => items.map(entry => entry.preview === item.preview ? {...entry,uploadedId:id} : entry));
        }
        setUploading(false);
      }
      const result = await api<{ post: Post }>(cabinId ? `/api/cabins/${encodeURIComponent(cabinId)}/posts` : "/api/posts", {
        method: "POST",
        body: JSON.stringify({
          body,
          replyToId,
          cabinId,
          quoteOfId: quote?.id,
          replyControl,
          mediaId: selected[0]?.video ? ids[0] : null,
          ...(ids.length && !selected[0]?.video ? { photoIds: ids } : {}),
          giphyId: gif?.id ?? null,
          communityGifId:rawGifId??(communityGif?.kind==="meme"?null:communityGif?.id??null),
          ...(communityGif?.kind==="meme"?{communityMemeId:communityGif.id}:{}),
          confirmPii,
        }),
      });
      setBody("");
      clearMedia();
      setPii([]);
      if (compact) setExpanded(false);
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
    <div className={compact ? `composer ${styles.composer} ${!expanded ? styles.collapsed : ""}` : "composer"} data-composer-expanded={compact ? expanded : undefined}>
      {quote ? <div className="quote small">Quoting @{quote.author.handle}: {quote.body.slice(0, 140)}</div> : null}
      <MentionTextarea
        input={input}
        rows={compact && !expanded ? 1 : undefined}
        onFocus={compact ? () => setExpanded(true) : undefined}
        label={replyToId ? "Write a reply" : quote ? "Write a quote" : "Write a post"}
        disabled={busy||converting}
        body={body}
        onChange={(value) => {
          setBody(value);setConversionStatus("");
          if (pii.length) { setPii([]); setError(""); }
        }}
        placeholder={replyToId ? "Write a reply" : quote ? "Add your comment" : "What’s the word, eh?"}
      />
      <div id={compactActionsId} hidden={compact && !expanded} className={compact ? styles.composerDetails : undefined}>
      {blockedLink?<p className="small muted" role="alert">{PUBLIC_LINK_WARNING}</p>:null}
      {convertible?<div className="small"><p>{CONVERSION_CONSENT}</p><button type="button" className="ghost" disabled={busy||converting} onClick={convertShare}>{converting?"Checking public link…":`Convert ${convertible.provider} link privately`}</button></div>:null}
      {conversionStatus?<p role="status" className="small muted">{conversionStatus}</p>:null}
      {communityGif?<div className="media"><CommunityGifAttachment key={communityGif.id} gif={communityGif} report={false}/><button type="button" className="ghost" onClick={clearMedia} disabled={busy}>Remove {communityGif.kind==="meme"?"meme":"GIF"}</button></div>:null}
      {gif ? <div className="media">
        <GiphyMedia key={String(gif.id)} id={String(gif.id)} selected={gif} />
        <div className="small muted">GIF attachment</div>
        <button className="ghost" type="button" disabled={busy} onClick={clearMedia}>Remove</button>
      </div> : null}
      {rawGif?<div className="media stack"><strong>GIF attachment</strong><p className="small muted">Your GIF is not added to the public GIF library. Attaching it to a post requests safety review before other members can see it.</p><label><input type="checkbox" checked={rawGif.rights} disabled={busy} onChange={e=>setRawGif(current=>current?{...current,rights:e.target.checked}:null)}/> I made this GIF or have permission to share it.</label><button type="button" className="ghost" disabled={busy} onClick={clearMedia}>Remove GIF</button></div>:null}
      {selected.length ? <>
        <div className={selected.length > 1 ? "photo-grid" : "media"}>
          {selected.map((item,index) => <div className="photo-preview" key={item.preview}>
            {item.video ? <video className="post-video" src={item.preview} controls playsInline preload="metadata" aria-label="Video preview" onLoadedMetadata={event => {
              const duration = event.currentTarget.duration;
              setSelected(items => items.map(entry => entry.preview === item.preview ? {...entry,duration} : entry));
            }} /> : <img src={item.preview} alt={selected.length === 1 ? "Photo preview" : `Photo ${index+1} preview`} />}
            <button className="ghost" type="button" disabled={busy} onClick={() => removePhoto(item.preview)} aria-label={selected.length === 1 ? "Remove" : `Remove photo ${index+1}`}>Remove</button>
          </div>)}
        </div>
        {!selected[0]?.video ? <p className="small muted">{selected.length}/4 photos</p> : null}
      </> : null}
      {pii.length > 0 ? (
        <p className="small error">
          This may include personal information ({pii.join(", ")}). Publishing it can put someone at risk.
        </p>
      ) : null}
      {durationError || error ? <p className="small error" role="alert">{durationError || error}</p> : null}
      {uploading ? <p className="small muted" role="status">{rawGif ? "Uploading GIF…" : selected[0]?.video ? "Uploading and processing video… Keep this page open." : "Uploading photos…"}</p> : null}
      <div className={attachmentStyles.controls} data-composer-media-controls>
        <input ref={fileInput} hidden type="file" multiple disabled={fileDisabled} accept={`image/jpeg,image/png,image/webp,image/gif,${VIDEO_ACCEPT}`}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void choose(files);
          }} />
        <button type="button" className="ghost" disabled={fileDisabled} aria-describedby={mediaHintId} onClick={() => fileInput.current?.click()}>
          Add photo/video
        </button>
        <button type="button" className="ghost" disabled={busy || choosing || Boolean(rawGif) || selected.length > 0} onClick={() => setPickerOpen(true)}>
          Add GIF
        </button>
        <span className="sr-only" id={mediaHintId}>Up to four photos, 4 MB each, or one video or GIF. Videos up to {MAX_VIDEO_DURATION} seconds, {MAX_VIDEO_MIB} MB and 1080p. Longer clips are compressed for playback.</span>
      </div>
      <div className="spread composer-actions" style={{ marginTop: 10 }}>
        <div className="row">
          <select disabled={busy} className="field" style={{ width: "auto" }} value={replyControl} onChange={(e) => setReplyControl(e.target.value)}>
            <option value="everyone">Replies: Everyone</option>
            <option value="following">Replies: People I follow</option>
            <option value="mentioned">Replies: Mentioned only</option>
          </select>
          <span className="small muted">{body.length}/2000</span>
        </div>
        <div className="row">
          {compact && !dirty && !busy && !converting ? <button type="button" className="ghost" onClick={() => { setExpanded(false); requestAnimationFrame(() => expandButton.current?.focus({preventScroll:true})); }}>Collapse</button> : null}
          {onCancel ? <button className="ghost" type="button" disabled={busy} onClick={cancel}>Cancel</button> : null}
          {pii.length > 0 ? (
            <button className="danger" type="button" disabled={busy||choosing||converting||blockedLink||Boolean(durationError)||Boolean(rawGif&&!rawGif.rights)} onClick={() => submit(true)}>
              Post anyway
            </button>
          ) : (
            <button className="primary" type="button" disabled={busy||choosing||converting||blockedLink||Boolean(durationError)||Boolean(rawGif&&!rawGif.rights)} onClick={() => submit(false)}>
              {busy ? "Posting…" : replyToId ? "Reply" : quote ? "Post quote" : "Full Send"}
            </button>
          )}
        </div>
      </div>
      </div>
      {compact && !expanded ? <button ref={expandButton} className={styles.expandComposer} type="button" aria-label="Expand post composer" aria-controls={compactActionsId} aria-expanded={false} onClick={() => { setExpanded(true); input.current?.focus({preventScroll:true}); }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      </button> : null}
      {pickerOpen ? (
        <GifPicker
          onClose={() => setPickerOpen(false)}
          onSelect={attachGif}
          onCommunitySelect={attachCommunityGif}
        />
      ) : null}
    </div>
  );
}
