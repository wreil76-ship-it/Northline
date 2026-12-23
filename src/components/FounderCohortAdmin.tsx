"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/client";

type State = { initialized: boolean; slotsClaimed: number; available: number };

export function FounderCohortAdmin() {
  const [state, setState] = useState<State | null>(null);
  const [excluded, setExcluded] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function refresh() {
    setError("");
    try { setState(await api<State>("/api/admin/founder-badges")); }
    catch (err) { setError((err as Error).message); }
  }
  useEffect(() => { void refresh(); }, []);
  async function activate(event: FormEvent) {
    event.preventDefault();
    if (busy || confirm !== "ACTIVATE FIRST 100" || state?.initialized !== false) return;
    setBusy(true);
    setError("");
    try {
      const next = await api<State>("/api/admin/founder-badges", {
        method: "POST",
        body: JSON.stringify({
          confirm, cohort: "existing-members-at-activation",
          excludeHandles: excluded.split(/[\s,]+/).filter(Boolean).map((value) => value.replace(/^@/, "")),
        }),
      });
      setState(next); setExcluded(""); setConfirm("");
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  }
  return <section className="panel stack" aria-label="First 100 founder cohort">
    <h2>1st 100 founder badges</h2>
    {error ? <p role="alert" className="error">{error}</p> : null}
    {!state ? <button type="button" className="ghost" onClick={() => void refresh()}>Check cohort status</button> : state.initialized ?
      <p>{state.slotsClaimed} of 100 permanent slots claimed. {state.available} remain for new registrations. Deleting or suspending an account does not release its slot.</p> :
      <form className="stack" onSubmit={activate}>
        <p>This irreversible one-time setup recognizes the earliest genuine accounts still registered when activated, in account creation order. Accounts deleted before activation cannot be reconstructed. Remaining slots are reserved for future registrations; no slot can be reassigned later.</p>
        <label className="stack">Known test account handles to exclude (optional; exact handles, separated by spaces or commas)
          <input className="field" value={excluded} onChange={(e) => setExcluded(e.target.value)} disabled={busy} autoComplete="off" maxLength={420} />
        </label>
        <label className="stack">Type ACTIVATE FIRST 100 to confirm permanently
          <input className="field" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={busy} autoComplete="off" />
        </label>
        <button type="submit" className="primary" disabled={busy || confirm !== "ACTIVATE FIRST 100"}>{busy ? "Activating…" : "Activate cohort"}</button>
      </form>}
  </section>;
}
