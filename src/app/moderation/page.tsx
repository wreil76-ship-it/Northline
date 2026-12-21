"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useMe } from "@/components/AppFrame";
import { canReviewReports } from "@/lib/staff-navigation";
import { api } from "@/lib/client";
import { PostAttachment } from "@/components/PostCard";

type QueueItem = {
  id: string;
  category: string;
  status: string;
  details: string;
  reporter_handle: string;
  target_handle: string | null;
  post_body: string | null;
  post_id: string | null;
  post_removed: boolean | null;
  media_id: string | null;
  media_mime: string | null;
  message_evidence: string | null;
  post_hidden: boolean | null;
  pii_flags: string[] | null;
  outcome: string | null;
};

export default function ModerationPage() {
  const { me } = useMe();
  const canReview = canReviewReports(me);
  const [reports, setReports] = useState<QueueItem[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  async function load() {
    try {
      const data = await api<{ reports: QueueItem[] }>("/api/moderation");
      setReports(data.reports);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => {
    if (canReview) void load();
    else { setReports([]); setNotes({}); setLoaded(false); }
  }, [canReview, me?.id]);

  async function act(id: string, action: string) {
    setError("");
    try {
      await api(`/api/moderation/${id}`, { method: "POST", body: JSON.stringify({ action, note: notes[id] || "" }) });
      await load();
    } catch (err) {
      setError((err as Error).message);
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
      </nav>
      {error ? <p className="panel error">{error}</p> : null}
      {!loaded ? <div className="empty">Loading reports…</div> : null}
      {loaded && reports.length === 0 ? <div className="empty">No reports in the queue.</div> : null}
      {reports.map((report) => (
        <div key={report.id} className="panel stack">
          <div className="spread">
            <b>{report.category}</b>
            <span className="badge">{report.status}</span>
          </div>
          <p className="small muted">Reported by @{report.reporter_handle} · target @{report.target_handle}</p>
          <p>{report.message_evidence ? "Reported direct message" : report.post_body || (report.post_id ? "Reported post" : "Profile report")}</p>
          {report.media_id && !report.post_removed ? <div className="media"><PostAttachment id={report.media_id} reportId={report.id} kind={report.media_mime === "video/mp4" ? "video" : "image"} /></div> : null}
          {report.message_evidence ? <p className="dm-body">{report.message_evidence}</p> : null}
          {report.pii_flags && report.pii_flags.length > 0 ? <span className="badge warn">PII flags: {report.pii_flags.join(", ")}</span> : null}
          {report.details ? <p className="small">{report.details}</p> : null}
          {report.outcome ? <p className="small ok">Outcome: {report.outcome}</p> : null}
          {report.status === "open" || report.status === "reviewing" ? (
            <>
              <textarea className="field" placeholder="Written reason" value={notes[report.id] || ""} onChange={(e) => setNotes({ ...notes, [report.id]: e.target.value })} />
              <div className="row">
                <button className="ghost" onClick={() => act(report.id, "review")}>Mark reviewing</button>
                {report.post_id ? <button className="ghost" onClick={() => act(report.id, "hide")}>Hide post</button> : null}
                {report.post_id ? <button className="danger" onClick={() => act(report.id, "remove")}>Remove post</button> : null}
                <button className="ghost" onClick={() => act(report.id, "warn")}>Warn user</button>
                <button className="danger" onClick={() => act(report.id, "suspend")}>Suspend account</button>
                <button className="ghost" onClick={() => act(report.id, "dismiss")}>Dismiss</button>
              </div>
            </>
          ) : (
            <p className="small muted">This report is closed.</p>
          )}
        </div>
      ))}
    </>
  );
}
