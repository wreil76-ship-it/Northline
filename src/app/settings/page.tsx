"use client";

import { useEffect, useState } from "react";
import { useMe } from "@/components/AppFrame";
import { RecoveryCodesPanel } from "@/components/RecoveryCodes";
import { EngagementPreference } from "@/components/EngagementTracker";
import { Avatar } from "@/components/Avatar";
import { api } from "@/lib/client";
import { prepareAvatar, saveAvatarOnce } from "@/lib/avatar-client";

type SessionRow = { id: string; userAgent: string; lastSeenAt: string; current: boolean };

export default function SettingsPage() {
  const { me, refresh } = useMe();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [requests, setRequests] = useState<Array<{ handle: string; displayName: string; avatarColor: string; avatarUrl: string | null }>>([]);
  const [confirm, setConfirm] = useState("");
  const [unusedCodes, setUnusedCodes] = useState<number | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [freshCodes, setFreshCodes] = useState<string[]>([]);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarPreparing, setAvatarPreparing] = useState(false);
  const [avatarMessage, setAvatarMessage] = useState("");
  const [avatarError, setAvatarError] = useState("");
  const [form, setForm] = useState({
    displayName: "",
    bio: "",
    province: "",
    visibility: "public",
    hideFollowLists: false,
    searchIndexable: true,
    mentionPolicy: "everyone",
    replyPolicy: "everyone",
    dmPolicy: "following",
  });

  useEffect(() => {
    if (!me) return;
    setForm({
      displayName: me.displayName,
      bio: me.bio,
      province: me.province || "",
      visibility: me.visibility,
      hideFollowLists: me.hideFollowLists,
      searchIndexable: me.searchIndexable,
      mentionPolicy: me.mentionPolicy,
      replyPolicy: me.replyPolicy,
      dmPolicy: me.dmPolicy,
    });
    api<{ sessions: SessionRow[] }>("/api/sessions").then((data) => setSessions(data.sessions));
    api<{ requests: Array<{ handle: string; displayName: string; avatarColor: string; avatarUrl: string | null }> }>("/api/requests").then((data) => setRequests(data.requests));
    api<{ unused: number }>("/api/recovery-codes").then((data) => setUnusedCodes(data.unused));
  }, [me]);

  async function save() {
    setError("");
    try {
      await api("/api/me", { method: "PATCH", body: JSON.stringify(form) });
      await refresh();
      setMessage("Privacy settings saved.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    if (!avatarFile) {
      setAvatarPreview(null);
      return;
    }
    const preview = URL.createObjectURL(avatarFile);
    setAvatarPreview(preview);
    return () => URL.revokeObjectURL(preview);
  }, [avatarFile]);

  async function chooseAvatar(file: File) {
    setAvatarPreparing(true);
    setAvatarError("");
    setAvatarMessage("");
    setAvatarFile(null);
    setAvatarPreview(null);
    try {
      const prepared = await prepareAvatar(file);
      setAvatarFile(prepared);
    } catch (err) {
      setAvatarError((err as Error).message);
    } finally {
      setAvatarPreparing(false);
    }
  }

  async function saveAvatar() {
    if (!avatarFile || !me) return;
    setAvatarError("");
    setAvatarMessage("");
    setAvatarBusy(true);
    try {
      const form = new FormData();
      form.set("file", avatarFile);
      await saveAvatarOnce(
        () => api("/api/me/avatar", { method: "POST", body: form }),
        async () => {
          const result = await api<{ user: { id: string; avatarId: string | null } | null }>("/api/me", { cache: "no-store" });
          return result.user?.id === me.id ? result.user.avatarId : null;
        },
        me.avatarId ?? null,
      );
      setAvatarPreview(null);
      setAvatarFile(null);
      setAvatarMessage("Profile picture saved.");
      await refresh().catch(() => {
        setAvatarMessage("Profile picture saved. Reload this page if the old photo is still showing.");
      });
    } catch (err) {
      setAvatarError((err as Error).message);
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeAvatar() {
    setAvatarError("");
    setAvatarMessage("");
    setAvatarBusy(true);
    try {
      await api("/api/me/avatar", { method: "DELETE" });
      setAvatarPreview(null);
      setAvatarFile(null);
      await refresh();
      setAvatarMessage("Profile picture removed.");
    } catch (err) {
      setAvatarError((err as Error).message);
    } finally {
      setAvatarBusy(false);
    }
  }

  if (!me) return null;
  return (
    <>
      <div className="topbar">
        <h1>Privacy & Security Center</h1>
        <a className="ghost" href="/charter">Charter</a>
      </div>
      <EngagementPreference memberId={me.id} />
      <div className="panel stack">
        <h2>Profile picture</h2>
        <div className="row">
          <Avatar
            name={me.displayName}
            color={me.avatarColor}
            src={avatarPreview || me.avatarUrl}
            size={88}
            className="avatar-lg"
          />
          <div className="stack">
            <p className="small muted">Your photo is resized on this device before upload. Location data is not included in the saved image.</p>
            <label className="avatar-file-field">
              <span>{me.avatarUrl ? "Replace profile picture" : "Choose a profile picture"}</span>
              <input
                type="file"
                className="avatar-visible-file-input"
                accept="image/*"
                disabled={avatarBusy || avatarPreparing}
                onChange={(event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  if (file) void chooseAvatar(file).finally(() => { input.value = ""; });
                }}
              />
            </label>
            {avatarPreparing ? <p className="small muted" role="status">Preparing your photo…</p> : null}
          </div>
        </div>
        {avatarPreview ? (
          <p className="small muted">Preview of the photo you selected. Save it to use this picture on your profile.</p>
        ) : null}
        <div className="row">
          <button className="primary" disabled={!avatarFile || avatarBusy || avatarPreparing} onClick={saveAvatar}>
            {me.avatarUrl ? "Replace photo" : "Save photo"}
          </button>
          {me.avatarUrl ? (
            <button className="ghost" disabled={avatarBusy || avatarPreparing} onClick={removeAvatar}>
              Remove photo
            </button>
          ) : null}
        </div>
        {avatarMessage ? <p className="ok">{avatarMessage}</p> : null}
        {avatarError ? <p className="error" role="alert">{avatarError}</p> : null}
      </div>
      <div className="panel stack">
        <label>Display name<input className="field" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
        <label>Bio<textarea className="field" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} /></label>
        <label>Location, optional
          <input
            className="field"
            value={form.province}
            onChange={(e) => setForm({ ...form, province: e.target.value })}
            placeholder="e.g. Belleville, ON or Canada"
          />
          <span className="small muted">A Canadian country, province, or territory lets your new posts appear in the Canada only feed. Location is optional.</span>
        </label>
        <label>Account visibility
          <select className="field" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })}>
            <option value="public">Public</option>
            <option value="approved">Approved followers only</option>
          </select>
        </label>
        <label className="row"><input type="checkbox" checked={form.hideFollowLists} onChange={(e) => setForm({ ...form, hideFollowLists: e.target.checked })} /> Hide your Crew and Crowd lists</label>
        <label className="row"><input type="checkbox" checked={!form.searchIndexable} onChange={(e) => setForm({ ...form, searchIndexable: !e.target.checked })} /> Opt out of public search indexing</label>
        <label>Who can mention you
          <select className="field" value={form.mentionPolicy} onChange={(e) => setForm({ ...form, mentionPolicy: e.target.value })}>
            <option value="everyone">Everyone</option>
            <option value="following">People I follow</option>
            <option value="mentioned">Mentioned only</option>
          </select>
        </label>
        <label>Default reply control
          <select className="field" value={form.replyPolicy} onChange={(e) => setForm({ ...form, replyPolicy: e.target.value })}>
            <option value="everyone">Everyone</option>
            <option value="following">People I follow</option>
            <option value="mentioned">Mentioned only</option>
          </select>
        </label>
        <label>Who can send you direct messages
          <select className="field" value={form.dmPolicy} onChange={(e) => setForm({ ...form, dmPolicy: e.target.value })}>
            <option value="following">People I follow</option>
            <option value="everyone">Everyone</option>
            <option value="off">Off</option>
          </select>
          <span className="small muted">Off stops all new incoming messages, including replies in existing chats. You can still read past messages.</span>
        </label>
        <button className="primary" onClick={save}>Save settings</button>
        {message ? <p className="ok">{message}</p> : null}
        {error ? <p className="error">{error}</p> : null}
      </div>

      {requests.length > 0 ? (
        <div className="panel stack">
          <h2>Follow requests</h2>
          {requests.map((request) => (
            <div key={request.handle} className="spread">
              <span className="row">
                <Avatar name={request.displayName} color={request.avatarColor} src={request.avatarUrl} />
                <span>{request.displayName} @{request.handle}</span>
              </span>
              <div className="row">
                <button className="primary" onClick={async () => {
                  await api(`/api/users/${request.handle}/relate`, { method: "POST", body: JSON.stringify({ action: "approve" }) });
                  setRequests((current) => current.filter((item) => item.handle !== request.handle));
                }}>Approve</button>
                <button className="ghost" onClick={async () => {
                  await api(`/api/users/${request.handle}/relate`, { method: "POST", body: JSON.stringify({ action: "deny" }) });
                  setRequests((current) => current.filter((item) => item.handle !== request.handle));
                }}>Deny</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="panel stack">
        <h2>Recovery codes</h2>
        <p className="muted">
          {unusedCodes === null
            ? "Checking how many unused recovery codes you have."
            : unusedCodes === 0
              ? "You have no unused recovery codes. Generate a set so you can reset your password later."
              : unusedCodes === 1
                ? "You have 1 unused recovery code left."
                : `You have ${unusedCodes} unused recovery codes left.`}
        </p>
        {recoveryMessage ? <p className="ok">{recoveryMessage}</p> : null}
        {recoveryError ? <p className="error">{recoveryError}</p> : null}
        {freshCodes.length > 0 ? (
          <RecoveryCodesPanel
            codes={freshCodes}
            continueLabel="I saved these new codes"
            onContinue={() => {
              setFreshCodes([]);
              setRecoveryMessage("");
            }}
          />
        ) : (
          <>
            <p className="muted">
              Generating a new set asks for your current password and turns off every older code.
            </p>
            <input
              className="field"
              type="password"
              placeholder="Current password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
            <button
              className="primary"
              type="button"
              onClick={async () => {
                setRecoveryError("");
                setRecoveryMessage("");
                try {
                  const data = await api<{ recoveryCodes: string[]; unused: number }>("/api/recovery-codes", {
                    method: "POST",
                    body: JSON.stringify({ password: currentPassword }),
                  });
                  setFreshCodes(data.recoveryCodes);
                  setUnusedCodes(data.unused);
                  setCurrentPassword("");
                  setRecoveryMessage("New recovery codes are ready. Save them before you leave this page.");
                } catch (err) {
                  setRecoveryError((err as Error).message);
                }
              }}
            >
              {unusedCodes === 0 ? "Generate recovery codes" : "Generate a new set"}
            </button>
          </>
        )}
      </div>

      <div className="panel stack">
        <h2>Active sessions</h2>
        {sessions.map((session) => (
          <div key={session.id} className="spread">
            <div>
              <div>{session.current ? "This browser" : "Other session"}</div>
              <div className="small muted">{session.userAgent}</div>
            </div>
            <button className="ghost" onClick={async () => {
              await api(`/api/sessions/${session.id}`, { method: "DELETE" });
              if (session.current) window.location.href = "/";
              else setSessions((current) => current.filter((item) => item.id !== session.id));
            }}>Revoke</button>
          </div>
        ))}
      </div>

      <div className="panel stack">
        <h2>Your data</h2>
        <a className="ghost" href="/api/export" style={{ display: "inline-block", width: "fit-content" }}>Export my data (JSON)</a>
        <p className="small muted">Deletion removes your account, posts, messages, sessions and related records from the active service. Other members’ reports may retain selected evidence for safety or legal reasons, and protected backups may persist. Read the <a href="/charter">Privacy &amp; Safety Charter</a> for details.</p>
        <input className="field" placeholder={`Type ${me.handle} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <button className="danger" onClick={async () => {
          try {
            await api("/api/account", { method: "DELETE", body: JSON.stringify({ confirm }) });
            window.location.href = "/";
          } catch (err) {
            setError((err as Error).message);
          }
        }}>Delete my account</button>
      </div>
    </>
  );
}
