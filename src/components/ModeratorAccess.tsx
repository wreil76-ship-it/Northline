"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";

type Moderator = { handle: string; suspended: boolean };

export function ModeratorAccess() {
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const [moderators, setModerators] = useState<Moderator[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<{ handle: string; role: "moderator" | "user" } | null>(null);

  async function load() {
    const result = await api<{ moderators: Moderator[] }>("/api/admin/moderator");
    setModerators(result.moderators);
  }
  useEffect(() => { void load().catch((err: Error) => setError(err.message)); }, []);

  async function confirm() {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const next = await api<{ handle: string; role: string }>("/api/admin/moderator",
        { method: "POST", body: JSON.stringify(pending) });
      setMessage(next.role === "moderator" ? `Granted moderator access to @${next.handle}.` : `Revoked moderator access from @${next.handle}.`);
      setPending(null);
      setHandle("");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel stack">
    <div className="spread"><h2>Moderator access</h2><Link href="/context-review">Review Context Notes</Link></div>
    <p className="small muted">Moderators can review reports and Context Notes, hide or remove content, and suspend accounts. They can’t grant moderator or owner access.</p>
    <form className="row" onSubmit={(e) => {
      e.preventDefault();
      const exact = handle.trim().replace(/^@/, "");
      if (exact) { setPending({ handle: exact, role: "moderator" }); setError(""); setMessage(""); }
    }}>
      <label>Member handle<input className="field" value={handle} onChange={(e) => setHandle(e.target.value)}
        maxLength={21} placeholder="@handle" required disabled={busy || !!pending} /></label>
      <button className="primary" type="submit" disabled={busy || !!pending}>Make moderator</button>
    </form>
    {pending ? <div className="quote stack">
      <b>{pending.role === "moderator" ? "Grant" : "Revoke"} moderator access for @{pending.handle}?</b>
      <div className="row">
        <button className={pending.role === "moderator" ? "primary" : "danger"} type="button"
          disabled={busy} onClick={() => void confirm()}>{busy ? "Saving…" : "Confirm"}</button>
        <button className="ghost" type="button" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
      </div>
    </div> : null}
    {error ? <p className="small error" role="alert">{error}</p> : null}
    {message ? <p className="small ok" role="status">{message}</p> : null}
    {moderators?.length === 0 ? <p className="small muted">No appointed moderators yet.</p> : null}
    {moderators?.map((m) => <div className="spread" key={m.handle}>
      <span>@{m.handle}{m.suspended ? " (suspended)" : ""}</span>
      <button className="ghost" type="button" disabled={busy || !!pending}
        onClick={() => { setPending({ handle: m.handle, role: "user" }); setError(""); setMessage(""); }}>Revoke access</button>
    </div>)}
  </section>;
}
