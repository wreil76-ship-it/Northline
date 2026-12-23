"use client";

import { useRef, useState } from "react";
import { PhotoViewer } from "./PhotoViewer";

export function PostPhoto({ src, quoted }: { src: string; quoted?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [viewing, setViewing] = useState(false);
  const label = quoted ? "Quoted post photo" : "Post photo";

  function openPhoto() {
    if (!dialog.current || dialog.current.open) return;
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
      <PhotoViewer dialog={dialog} trigger={trigger} label={label} src={viewing ? src : null} onClose={() => setViewing(false)} />
    </>
  );
}
