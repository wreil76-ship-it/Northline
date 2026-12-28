"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useMe } from "@/components/AppFrame";
import { canReviewReports } from "@/lib/staff-navigation";
import { api } from "@/lib/client";
import { PodcastPlayer } from "@/components/PodcastPlayer";
import { PostAttachment } from "@/components/PostCard";
import { REPORT_CATEGORIES, PRIORITY_REPORT_CATEGORIES, reportCategoryLabel } from "@/lib/report-categories";

type QueueItem = {
  id: string;
  category: string;
  status: string;
  details: string;
  reporter_handle: string | null;
  child_safety_case?: {targetType: string} | null;
  target_type: string;
  created_at: string;
  resolved_at: string | null;
  moderator_note: string | null;
  target_handle: string | null;
  post_body: string | null;
  edited_at?: string | null;
  post_edits?: {body:string; replaced_at:string}[];
  post_id: string | null;
  post_removed: boolean | null;
  media_id: string | null;
  community_gif_id?:string|null;
  community_gif_actionable?:boolean;
  podcast_episode_id?:string|null;
  podcast_actionable?:boolean;
  live_report?:boolean;
  extra_photo_ids?: string[];
  media_mime: string | null;
  message_evidence: string | null;
  post_hidden: boolean | null;
  pii_flags: string[] | null;
  outcome: string | null;
};

type Counts = { open: number; reviewing: number; closed: number; urgent: number };
type Queue = { reports: QueueItem[]; counts: Counts; hasMore: boolean };


function readableDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

export default function ModerationPage() {
  const { me } = useMe();
  const canReview = canReviewReports(me);
  const [reports, setReports] = useState<QueueItem[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState("active");
  const [category, setCategory] = useState("all");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [gifPreview,setGifPreview]=useState<string|null>(null);

  useEffect(() => {
    let cancelled = false;
    setReports([]);setGifPreview(null);
    setLoaded(false);
    setHasMore(false);
    if (!canReview) { setNotes({}); setCounts(null); return; }
    async function load() {
      try {
        const query = new URLSearchParams({ status, category, page: String(page) });
        const data = await api<Queue>("/api/moderation?" + query);
        if (cancelled) return;
        setReports(data.reports);
        setCounts(data.counts);
        setHasMore(data.hasMore);
      } catch (err) {
        if (!cancelled) { setCounts(null); setError((err as Error).message); }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [canReview, me?.id, status, category, page, refresh]);

  async function act(id: string, action: string) {
    if (busy) return;
    if (["remove", "suspend"].includes(action) && !window.confirm(action === "remove" ? "Remove this reported item?" : "Suspend this reported account?")) return;
    setError("");
    setBusy(true);
    try {
      await api(`/api/moderation/${id}`, { method: "POST", body: JSON.stringify({ action, note: notes[id] || "" }) });
      setNotes((old) => { const next = { ...old }; delete next[id]; return next; });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setRefresh((old) => old + 1);
    }
  }

  if (!me) return null;
  if (!canReview) return <div className="empty">Moderator access required.</div>;

  return (
    <>
      <div className="topbar"><h1>Moderation queue</h1></div>
      <nav className="panel row" aria-label="Moderator tools">
        <Link href="/moderation" aria-current="page" className="ghost">Reports</Link>
        <Link href="/context-review" className="ghost">Context Notes</Link>
        <Link href="/moderation/media" className="ghost">Media review</Link><Link href="/moderation/go-live" className="ghost">Live room control</Link><Link href="/moderation/community-gifs" className="ghost">GIF review</Link>{me.podcastPilot?<Link href="/podcasts/review" className="ghost">Podcast review</Link>:null}
      </nav>
      <section className="panel stack" aria-label="Queue filters">
        {counts ? <div className="row" aria-live="polite">
          <span className="badge warn">Priority reports: {counts.urgent}</span>
          <span className="badge">Open: {counts.open}</span>
          <span className="badge">Reviewing: {counts.reviewing}</span>
          <span className="badge">Closed: {counts.closed}</span>
        </div> : null}
        <p className="small muted">Child safety reports are routed privately to the designated owner. Reports of threats, doxxing, nonconsensual intimate imagery and graphic violence are also priority cases. A report is a claim, not proof of a violation. Older active reports are next.</p>
        <div className="row">
          <label className="stack">Status
            <select className="field" value={status} disabled={busy} onChange={(e) => { setStatus(e.target.value); setPage(1); setError(""); }}>
              <option value="active">Needs review</option>
              <option value="open">Open</option>
              <option value="reviewing">Reviewing</option>
              <option value="closed">Closed</option>
              <option value="all">All reports</option>
            </select>
          </label>
          <label className="stack">Category
            <select className="field" value={category} disabled={busy} onChange={(e) => { setCategory(e.target.value); setPage(1); setError(""); }}>
              <option value="all">All categories</option>
              {REPORT_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <button className="ghost" disabled={busy || !loaded} onClick={() => { setError(""); setRefresh((v) => v + 1); }}>Refresh queue</button>
        </div>
      </section>
      {error ? <p className="panel error" role="alert">{error}</p> : null}
      {!loaded ? <div className="empty">Loading reports…</div> : null}
      {loaded && reports.length === 0 ? <div className="empty">No reports match these filters.</div> : null}
      {reports.map((report) => report.child_safety_case ? (
        <div key={report.id} className="panel stack">
          <div className="spread"><b>Child safety · restricted case</b><span className="badge warn">Priority review</span><span className="badge">{report.status}</span></div>
          <p className="small">Case {report.id} · {report.child_safety_case.targetType} report · {readableDate(report.created_at)}</p>
          {report.live_report?<div><p className="small warn">Live referral: there is no recording. Only exact existing selected text or report metadata can be lawfully preserved. Follow the designated child safety contact procedure.</p><Link className="ghost" href={"/moderation/go-live?report="+encodeURIComponent(report.id)}>Restricted Live metadata</Link><Link className="ghost" href={"/admin/child-safety-holds?report="+encodeURIComponent(report.id)}>Restricted safeguarding process</Link></div>:<Link className="ghost" href={"/admin/child-safety-holds?report="+encodeURIComponent(report.id)}>Restricted safeguarding process</Link>}
          <p>No suspected material, previews or attachments are displayed here. Follow the restricted safeguarding procedure. Never download, copy or forward suspected illegal material. Contact emergency services if a child is in immediate danger.</p>
          {report.status === "open" ? <button className="ghost" disabled={busy} onClick={() => act(report.id, "review")}>Mark reviewing</button> : null}
        </div>
      ) : (
        <div key={report.id} className="panel stack">
          <div className="spread">
            <b>{reportCategoryLabel(report.category)}</b>
            {["open", "reviewing"].includes(report.status) && PRIORITY_REPORT_CATEGORIES.has(report.category) ? <span className="badge warn">Priority review</span> : null}
            <span className="badge">{report.status}</span>
          </div>
          <p className="small muted">{report.live_report?"Go Live":report.target_type} report{report.target_handle ? " · target @" + report.target_handle : ""} · {readableDate(report.created_at)}</p>
          <details className="small muted"><summary>Reporter (staff only)</summary>@{report.reporter_handle}</details>
          <p>{report.live_report?"Reported live discussion or publisher (no live recording)":report.message_evidence ? "Reported direct message" : report.target_type==="community_gif"?"Reported community GIF":report.target_type==="podcast_episode"?"Reported podcast recording":report.post_body || (report.post_id ? "Reported post" : "Profile report")}</p>
          {report.edited_at ? <p className="small muted">Edited {readableDate(report.edited_at)}</p> : null}
          {report.post_edits?.length ? <details className="small muted"><summary>Earlier post text (staff only)</summary>
            {report.post_edits.map((edit, index) => <div key={index}><p>Replaced {readableDate(edit.replaced_at)}</p><p className="dm-body">{edit.body}</p></div>)}
          </details> : null}
          {report.community_gif_actionable&&!report.community_gif_id?<p className="small muted">This GIF is no longer publicly listed; its ordinary report remains available without a media preview.</p>:null}
          {report.community_gif_id&&["open","reviewing"].includes(report.status)?gifPreview===report.id?<div><img className="media" src={"/api/community-gifs/"+encodeURIComponent(report.community_gif_id)+"?report="+encodeURIComponent(report.id)} alt="Reported community GIF"/><button className="ghost" onClick={()=>setGifPreview(null)}>Close preview</button></div>:<button className="ghost" onClick={()=>setGifPreview(report.id)}>Show reported GIF</button>:null}
          {report.podcast_episode_id?<PodcastPlayer id={report.podcast_episode_id} mode="report" reportId={report.id}/>:report.podcast_actionable?<p className="small muted">Recording preview unavailable; report actions remain available.</p>:null}
          {report.media_id && !report.post_removed ? <div className="media"><PostAttachment id={report.media_id} reportId={report.id} kind={report.media_mime === "video/mp4" ? "video" : "image"} /></div> : null}
          {!report.post_removed ? report.extra_photo_ids?.map(id => <div className="media" key={id}><PostAttachment id={id} reportId={report.id} kind="image" /></div>) : null}
          {report.message_evidence ? <p className="dm-body">{report.message_evidence}</p> : null}
          {report.pii_flags && report.pii_flags.length > 0 ? <span className="badge warn">PII flags: {report.pii_flags.join(", ")}</span> : null}
          {report.details ? <p className="small">{report.details}</p> : null}
          {report.outcome ? <p className="small ok">Outcome: {report.outcome}{report.resolved_at ? " · " + readableDate(report.resolved_at) : ""}</p> : null}
          {report.moderator_note && report.outcome && report.moderator_note !== report.outcome ? <p className="small">Reason: {report.moderator_note}</p> : null}
          {report.live_report?<Link className="ghost" href={"/moderation/go-live?report="+encodeURIComponent(report.id)}>Review exact Live report</Link>:["community_gif","podcast_episode"].includes(report.target_type)&&report.target_handle===me.handle&&["open","reviewing"].includes(report.status)?<p className="small muted">Another authorized moderator must review reports about your own {report.target_type==="community_gif"?"GIF":"recording"}.</p>:(report.status === "open" || report.status === "reviewing") ? (
            <>
              <label className="stack">Written reason (may be shown to the reporter or affected account; no private details)
                <textarea className="field" maxLength={500} value={notes[report.id] || ""} disabled={busy} onChange={(e) => setNotes((old) => ({ ...old, [report.id]: e.target.value }))} />
              </label>
              <div className="row">
                <button className="ghost" disabled={busy || report.status === "reviewing"} onClick={() => act(report.id, "review")}>Mark reviewing</button>
                {report.post_id||report.community_gif_actionable||report.podcast_actionable ? <button className="ghost" disabled={busy} onClick={() => act(report.id, "hide")}>Hide {report.podcast_actionable?"recording":report.community_gif_actionable?"GIF":"post"}</button> : null}
                {report.post_id||report.community_gif_id||report.podcast_actionable ? <button className="danger" disabled={busy} onClick={() => act(report.id, "remove")}>Remove {report.podcast_actionable?"recording":report.community_gif_actionable?"GIF":"post"}</button> : null}
                <button className="ghost" disabled={busy || !report.target_handle || (notes[report.id] || "").trim().length < 4} onClick={() => act(report.id, "warn")}>Warn user</button>
                <button className="danger" disabled={busy || !report.target_handle || (notes[report.id] || "").trim().length < 4} onClick={() => act(report.id, "suspend")}>Suspend account</button>
                <button className="ghost" disabled={busy || (notes[report.id] || "").trim().length < 4} onClick={() => act(report.id, "dismiss")}>Dismiss</button>
              </div>
            </>
          ) : (
            <p className="small muted">This report is closed.</p>
          )}
        </div>
      ))}
      {loaded && (page > 1 || hasMore) ? <nav className="panel spread" aria-label="Queue pages">
        <button className="ghost" disabled={busy || page === 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
        <span>Page {page}</span>
        <button className="ghost" disabled={busy || !hasMore} onClick={() => setPage((p) => p + 1)}>Next</button>
      </nav> : null}
    </>
  );
}
