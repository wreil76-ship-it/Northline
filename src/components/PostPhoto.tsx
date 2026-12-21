"use client";

import { useRef, useState } from "react";

export function PostPhoto({ src, quoted }: { src: string; quoted?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [viewing, setViewing] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = quoted ? "Quoted post photo" : "Post photo";

  function openPhoto() {
    if (!dialog.current || dialog.current.open) return;
    setFailed(false);
    setViewing(true);
    dialog.current.showModal();
  }

  return (
    <>
      <button ref={trigger} type="button" className="post-photo-trigger" onClick={openPhoto}
        aria-label={quoted ? "Enlarge quoted photo" : "Enlarge photo"} aria-haspopup="dialog">
        <img src={src} alt={label} loading="lazy" />
        <span className="post-photo-enlarge" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
          </svg>
        </span>
      </button>
      <dialog ref={dialog} className="post-photo-viewer" aria-label={label} onClose={() => {
        setViewing(false);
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
          {viewing && !failed ? <img src={src} alt={label} onError={() => setFailed(true)} /> : null}
          {failed ? <div role="status">This photo couldn’t be loaded.</div> : null}
        </div>
      </dialog>
    </>
  );
}
