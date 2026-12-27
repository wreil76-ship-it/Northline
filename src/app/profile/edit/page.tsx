"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { type Me, useMe } from "@/components/AppFrame";
import { ProfilePictureFields } from "@/components/ProfilePictureFields";
import { prepareAvatar, saveAvatarOnce } from "@/lib/avatar-client";
import { api } from "@/lib/client";

export default function EditProfilePage() {
  const { me, refresh } = useMe();
  // An account change cannot carry a selected image or form into another account.
  return me ? <ProfileEditor key={me.id} me={me} refresh={refresh} /> : null;
}

function ProfileEditor({ me, refresh }: { me: Me; refresh: () => Promise<void> }) {
  const router = useRouter();
  const profilePath = `/u/${encodeURIComponent(me.handle)}`;
  const initial = { displayName: me.displayName, bio: me.bio, province: me.province ?? "" };
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function choosePhoto(selected: File) {
    setPreparing(true);
    setError("");
    try {
      const prepared = await prepareAvatar(selected);
      setFile(prepared);
      setRemove(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPreparing(false);
    }
  }

  async function saveProfile() {
    if (preparing || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    let detailsSaved = false;
    try {
      const session = await api<{ user: { id: string } | null }>("/api/me", { cache: "no-store" });
      if (!active.current) return;
      if (session.user?.id !== me.id) throw new Error("Your sign-in changed. Reopen your profile to edit it.");
      // PATCH only fields the member changed, without including privacy settings.
      const changed: Partial<typeof form> = {};
      for (const field of ["displayName", "bio", "province"] as const) {
        if (form[field] !== saved[field]) changed[field] = form[field];
      }
      if (Object.keys(changed).length) {
        await api("/api/me", { method: "PATCH", body: JSON.stringify(changed) });
        setSaved(form);
        detailsSaved = true;
      }
      if (!active.current) return;
      if (file) {
        const upload = new FormData();
        upload.set("file", file);
        await saveAvatarOnce(
          () => api("/api/me/avatar", { method: "POST", body: upload }),
          async () => {
            const result = await api<{ user: { id: string; avatarId: string | null } | null }>("/api/me", { cache: "no-store" });
            return result.user?.id === me.id ? result.user.avatarId : null;
          },
          me.avatarId ?? null,
        );
        setFile(null);
      } else if (remove) {
        await api("/api/me/avatar", { method: "DELETE" });
        setRemove(false);
      }
      if (!active.current) return;
      try {
        await refresh();
        if (active.current) router.replace(profilePath);
      } catch {
        // Saved already. Reload the profile instead of retrying the mutation.
        if (active.current) window.location.replace(profilePath);
      }
    } catch (err) {
      setError((detailsSaved ? "Profile details were saved, but your photo could not be updated. " : "") + (err as Error).message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <div className="topbar">
        <div className="profile-topbar">
          <Link href={profilePath} className="ghost profile-back" aria-label="Back to your profile" aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>←</Link>
          <h1>Edit profile</h1>
        </div>
      </div>
      <form className="panel stack" aria-label="Edit your profile" onSubmit={(event) => {
        event.preventDefault();
        void saveProfile();
      }}>
        <h2>Profile picture</h2>
        <ProfilePictureFields me={me} preview={preview} removing={remove} busy={busy} preparing={preparing} select={choosePhoto} />
        {file ? (
          <button type="button" className="ghost" disabled={busy || preparing} onClick={() => setFile(null)}>Discard selected photo</button>
        ) : null}
        {me.avatarUrl && !file && !remove ? (
          <button type="button" className="ghost" disabled={busy || preparing} onClick={() => setRemove(true)}>Remove photo</button>
        ) : null}
        {remove ? (
          <div className="stack">
            <p className="small muted" role="status">Your photo will be removed when you save.</p>
            <button type="button" className="ghost" disabled={busy || preparing} onClick={() => setRemove(false)}>Keep photo</button>
          </div>
        ) : null}
        <label>Display name
          <input className="field" required minLength={2} maxLength={50} disabled={busy} value={form.displayName}
            onChange={(event) => setForm(current => ({ ...current, displayName: event.target.value }))} />
        </label>
        <label>Bio
          <textarea className="field" maxLength={160} disabled={busy} value={form.bio}
            onChange={(event) => setForm(current => ({ ...current, bio: event.target.value }))} />
        </label>
        <label>Location, optional
          <input className="field" maxLength={40} disabled={busy} value={form.province}
            placeholder="e.g. Belleville, ON or Canada"
            onChange={(event) => setForm(current => ({ ...current, province: event.target.value }))} />
          <span className="small muted">Only share a city, region, or country if you want to. No GPS is used.</span>
        </label>
        <button type="submit" className="primary" disabled={busy || preparing}>{busy ? "Saving…" : "Save profile"}</button>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <Link className="ghost" href={profilePath} aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>Cancel</Link>
        <Link className="small muted" href="/settings">Privacy &amp; security settings</Link>
      </form>
    </>
  );
}
