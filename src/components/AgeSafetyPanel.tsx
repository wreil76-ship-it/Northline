"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, ensureCsrf } from "@/lib/client";
import type { AgePolicy } from "@/lib/age-policy";
import { REPORT_CATEGORIES } from "@/lib/report-categories";
import { RecoveryCodesPanel } from "./RecoveryCodes";
type SafePost = {id: string; body: string; approvedAt: string};
type Report = {id: string; category: string; status: string; outcome: string | null};
export function AgeSafetyPanel({ policy, handle, refresh, logout }: {
  policy: AgePolicy; handle: string; refresh: () => Promise<void>; logout: () => Promise<void>;
}) {
  const [birthDate, setBirthDate] = useState("");
  const [confirm, setConfirm] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [posts, setPosts] = useState<SafePost[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [reportId, setReportId] = useState("");
  const [category, setCategory] = useState("");
  const feedRequest = useRef(0);
  async function loadFeed() {
    if (policy.access !== "teen") return;
    const generation = ++feedRequest.current;
    try {
      const [feed, status] = await Promise.all([
        api<{posts: SafePost[]}>("/api/youth/feed"), api<{reports: Report[]}>("/api/youth/report")
      ]);
      if (feedRequest.current !== generation) return;
      setPosts(feed.posts); setReports(status.reports); setLoaded(true);
    } catch { if (feedRequest.current === generation) {setPosts([]); setLoaded(true); setError("The reviewed feed is unavailable right now. Account controls remain available.");} }
  }
  useEffect(() => {
    if (policy.access !== "teen") return;
    function refreshVisible() {if (!document.hidden) void loadFeed();}
    void loadFeed();
    const timer = window.setInterval(refreshVisible, 30000);
    window.addEventListener("focus", refreshVisible);document.addEventListener("visibilitychange", refreshVisible);
    return () => {feedRequest.current++;clearInterval(timer);window.removeEventListener("focus", refreshVisible);document.removeEventListener("visibilitychange", refreshVisible);};
  }, [policy.access]);
  async function declare() {
    setBusy(true); setError(""); setNotice("");
    try {
      await ensureCsrf();
      await api("/api/age/declaration", { method:"POST", body:JSON.stringify({birthDate}) });
      await refresh();
    } catch (e) { setError((e as Error).message); }
    finally { setBirthDate(""); setBusy(false); }
  }
  async function regenerateCodes() {
    setBusy(true); setError("");
    try {
      await ensureCsrf();
      const result = await api<{recoveryCodes:string[]}>("/api/recovery-codes",{method:"POST",body:JSON.stringify({password:recoveryPassword})});
      setRecoveryCodes(result.recoveryCodes);
    } catch(e) {setError((e as Error).message);}
    finally {setRecoveryPassword("");setBusy(false);}
  }
  async function removeAccount() {
    setBusy(true); setError("");
    try {
      await ensureCsrf();
      await api("/api/account", { method:"DELETE", body:JSON.stringify({confirm}) });
      await refresh();
    } catch (e) { setError((e as Error).message); }
    finally { setConfirm(""); setBusy(false); }
  }
  async function respond(id: string, action: "report"|"hide") {
    setBusy(true); setError(""); setNotice("");
    try {
      await ensureCsrf();
      await api("/api/youth/report", { method:"POST", body:JSON.stringify({id, action, category: action === "report" ? category : undefined}) });
      setPosts(current => current.filter(post => post.id !== id));
      setReportId(""); setCategory("");
      setNotice(action === "report" ? "Report received. The post has been removed from this feed for review." : "Posts from this author are hidden from your feed.");
      await loadFeed();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <main className="charter" id="main">
    <div className="spread"><h1>Giv’er</h1><button className="ghost" onClick={() => void logout()}>Sign out</button></div>
    {policy.access === "declare" ? <section className="panel">
      <h2>Confirm your age</h2>
      {!policy.canRedeclare && <p>Eligibility checks are temporarily unavailable. Account controls remain available.</p>}
      <p>Enter your birth date to determine which account features are available. We keep only your age band and a coarse transition month, not your birth date. If a protected experience applies, your profile becomes private and existing access to your account is limited.</p>
    </section> : policy.access === "ineligible" ? <section className="panel">
      <h2>Account access is restricted</h2><p>You can use account controls below or contact support about an age declaration made in error.</p>
    </section> : <section className="panel">
      <h2>Reviewed Campfire</h2>
      <p>Your account is private. This is a protected, read-only feed for ages 13–17. Only specifically reviewed text can appear here; messages, general discovery, visual media, following and broadcasting are unavailable in this pilot.</p>
      <button className="ghost" disabled={busy} onClick={() => void loadFeed()}>Refresh reviewed feed</button>
      {!loaded ? <p role="status">Loading reviewed posts…</p> : !posts.length ? <p>No reviewed posts yet. Check back later.</p> : posts.map(post => <article key={post.id} className="panel">
        <p style={{whiteSpace:"pre-wrap"}}>{post.body}</p>
        <button className="ghost" disabled={busy} onClick={() => {setReportId(post.id); setCategory("");}}>Report</button>{" "}
        <button className="ghost" disabled={busy} onClick={() => void respond(post.id, "hide")}>Hide posts from this author</button>
        {reportId === post.id ? <div>
          <label>Reason<select className="field" value={category} onChange={e=>setCategory(e.target.value)}>
            <option value="">Choose reason</option>{REPORT_CATEGORIES.map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select></label>
          <button className="primary" disabled={busy || !category} onClick={() => void respond(post.id,"report")}>Send private report</button>{" "}
          <button className="ghost" onClick={()=>setReportId("")}>Cancel</button>
        </div> : null}
      </article>)}
      <h3>Your reports</h3>
      {reports.length ? reports.map(report=><p key={report.id}>{REPORT_CATEGORIES.find(c=>c[0]===report.category)?.[1] ?? "Safety report"}: {report.status}{report.outcome ? " · " + report.outcome : ""}</p>) : <p>No safety reports.</p>}
    </section>}
    {policy.canRedeclare ? <form onSubmit={e=>{e.preventDefault();void declare();}}>
      {policy.access === "teen" && <h2>Review age eligibility</h2>}
      <label>Birth date<input className="field" aria-label="Birth date" type="date" required value={birthDate} onChange={e=>setBirthDate(e.target.value)} disabled={busy}/></label>
      <button className="primary" disabled={busy || !birthDate}>{busy ? "Checking…" : "Confirm birth date"}</button>
    </form> : null}
    <section className="panel"><h2>Account controls</h2>
      <p><a href="/api/export" download>Download my data</a> · <Link href="/reset-password">Account recovery</Link> · <Link href="/support">Support</Link> · <Link href="/charter">Privacy &amp; Safety Charter</Link></p>
      <h3>Recovery codes</h3>
      <p>Regenerate your codes if you reset your password or lost access to the old ones. This invalidates the old set. Save the new codes privately.</p>
      {recoveryCodes.length ? <RecoveryCodesPanel codes={recoveryCodes} onContinue={()=>setRecoveryCodes([])}/> : <form onSubmit={e=>{e.preventDefault();void regenerateCodes();}}>
        <label>Current password<input className="field" type="password" autoComplete="current-password" value={recoveryPassword} onChange={e=>setRecoveryPassword(e.target.value)}/></label>
        <button className="ghost" disabled={busy || !recoveryPassword}>Regenerate recovery codes</button>
      </form>}
      <p>To permanently delete your account and associated active records, type your handle. This cannot be undone.</p>
      <label>Confirm handle<input className="field" value={confirm} onChange={e=>setConfirm(e.target.value)} autoComplete="off"/></label>
      <button className="ghost" disabled={busy || confirm!==handle} onClick={()=>void removeAccount()}>Permanently delete account</button>
    </section>
    {notice ? <p className="ok" role="status">{notice}</p> : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
  </main>;
}
