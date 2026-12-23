"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar";
import { PhotoViewer } from "./PhotoViewer";
import { api } from "@/lib/client";

export function ProfilePhoto({name, handle, color, src, canView}: {
  name: string; handle: string; color: string; src: string | null; canView: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [fullPhoto, setFullPhoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  function cleanup() {
    request.current?.abort();
    request.current = null;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  }
  useEffect(() => () => cleanup(), []);
  async function open() {
    if (!src || !canView || !loaded || failed || dialog.current?.open || !dialog.current) return;
    cleanup();
    setFullPhoto(null); setUnavailable(false); setLoading(true);
    const controller = new AbortController();
    request.current = controller;
    dialog.current.showModal();
    try {
      // Recheck the current profile policy, then fetch the same authorized,
      // processed avatar instead of reusing an old cached thumbnail.
      const {profile} = await api<{profile:{canView:boolean; avatarUrl:string|null}}>(
        "/api/users/" + encodeURIComponent(handle), {signal:controller.signal, cache:"no-store"});
      if (!profile.canView || profile.avatarUrl !== src || controller.signal.aborted) throw new Error("Unavailable");
      const response = await fetch(src, {credentials:"same-origin", cache:"no-store", redirect:"error", signal:controller.signal});
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw new Error("Unavailable");
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      if (blob.size > 8 * 1024 * 1024) throw new Error("Unavailable");
      objectUrl.current = URL.createObjectURL(blob);
      setFullPhoto(objectUrl.current);
    } catch {
      if (!controller.signal.aborted) setUnavailable(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  if (!canView || !src || failed) return <Avatar name={name} color={color} src={failed ? null : src} size={84} className="profile-avatar" />;
  return <>
    <button ref={trigger} type="button" className="profile-avatar-trigger profile-avatar" disabled={!loaded}
      aria-label={`Enlarge ${name} profile picture`} aria-haspopup="dialog" onClick={open}>
      <img src={src} alt="" width={76} height={76} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
    </button>
    <PhotoViewer dialog={dialog} trigger={trigger} label={`${name} profile picture`} src={fullPhoto}
      loading={loading} unavailable={unavailable} onClose={() => { cleanup(); setFullPhoto(null); setLoading(false); setUnavailable(false); }} />
  </>;
}
