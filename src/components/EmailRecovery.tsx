"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";

export function EmailRecovery() {
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    if (window.location.hash) window.history.replaceState(window.history.state, "", "/reset-password");
    if (value) setToken(value);
    setReady(true);
    api<{ available: boolean }>("/api/auth/forgot", { cache: "no-store" })
      .then((data) => setAvailable(data.available))
      .catch(() => setAvailable(false));
  }, []);

  async function requestLink() {
    setBusy(true); setNotice(""); setError("");
    try {
      const data = await api<{ message: string }>("/api/auth/forgot", {
        method: "POST", body: JSON.stringify({ email }),
      });
      setNotice(data.message);
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  }

  async function changePassword(fields: FormData) {
    setNotice(""); setError("");
    // Some password managers update the DOM without firing React's onChange.
    // Hash the values actually displayed/submitted, never stale state.
    const submitted = fields.get("new-password");
    const confirmation = fields.get("confirm-password");
    if (typeof submitted !== "string" || submitted !== confirmation) {
      setError("Your passwords do not match."); return;
    }
    setBusy(true);
    try {
      const data = await api<{ message: string }>("/api/auth/reset", {
        method: "POST", body: JSON.stringify({ token, password: submitted }),
      });
      setNotice(data.message);
      setPassword(""); setConfirm(""); setToken(""); setFinished(true);
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <section className="auth stack" aria-labelledby="recovery-title">
      <h1 id="recovery-title">Reset your password</h1>
      {!ready ? <p role="status">Opening password recovery…</p> : null}
      {ready && !finished && token ? (
        <form onSubmit={(event) => { event.preventDefault(); void changePassword(new FormData(event.currentTarget)); }}>
          <p className="small muted">Use at least 10 characters, with a letter and a number. The link works once and expires after 30 minutes.</p>
          <label>New password<input className="field" name="new-password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label>Confirm password<input className="field" name="confirm-password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
          <button className="primary" type="submit" disabled={busy || available !== true}>{busy ? "Updating password…" : "Update password"}</button>
          {available === false ? <p className="small muted">Email recovery isn't available right now.</p> : null}
          <button className="ghost" type="button" disabled={busy} onClick={() => { setToken(""); setPassword(""); setConfirm(""); setError(""); setNotice(""); }}>Request another link</button>
        </form>
      ) : null}
      {ready && !finished && !token ? (
        <>
          {available === null ? <p role="status">Checking recovery availability…</p> : null}
          {available === false ? <p className="small muted">Email recovery isn't available right now. You can still reset with a saved recovery code.</p> : null}
          {available === true ? (
            <form onSubmit={(event) => { event.preventDefault(); void requestLink(); }}>
              <p className="small muted">Enter the email address you used to sign up. You'll need access to that inbox. If you entered a different or incorrect address, use a saved recovery code instead. Your address and one-time link are shared with our email delivery provider (Resend) only to deliver the requested message.</p>
              <label>Email address<input className="field" type="email" required autoComplete="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              <button className="primary" type="submit" disabled={busy}>{busy ? "Requesting link…" : "Send reset link"}</button>
            </form>
          ) : null}
          <a className="ghost" href="/?recover=code">Use a saved recovery code</a>
        </>
      ) : null}
      {notice ? <p className="ok" role="status">{notice}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <a className="ghost" href="/">Back to sign in</a>
    </section>
  );
}
