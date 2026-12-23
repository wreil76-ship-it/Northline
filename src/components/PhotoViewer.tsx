"use client";

import type { RefObject } from "react";
import { useState } from "react";

// Shared modal for posted photos and authorized profile pictures.
export function PhotoViewer({dialog, trigger, label, src, loading = false, unavailable = false, onClose}: {
  dialog: RefObject<HTMLDialogElement | null>;
  trigger: RefObject<HTMLButtonElement | null>;
  label: string;
  src?: string | null;
  loading?: boolean;
  unavailable?: boolean;
  onClose: () => void;
}) {
  return <dialog ref={dialog} className="post-photo-viewer" aria-label={label} onClose={() => {
    onClose();
    trigger.current?.focus({ preventScroll: true });
  }}>
    <header className="post-photo-viewer-bar">
      <button type="button" onClick={() => dialog.current?.close()} aria-label="Close photo">
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </header>
    <div className="post-photo-stage" onClick={(event) => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }}>
      {src ? <ViewerImage key={src} src={src} label={label} /> : null}
      {loading ? <div role="status">Loading photo…</div> : null}
      {unavailable ? <div role="status">This photo couldn’t be loaded.</div> : null}
    </div>
  </dialog>;
}

function ViewerImage({src, label}: {src: string; label: string}) {
  const [failed, setFailed] = useState(false);
  return failed ? <div role="status">This photo couldn’t be loaded.</div> : <img src={src} alt={label} onError={() => setFailed(true)} />;
}
