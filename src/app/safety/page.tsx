"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { canReviewContext } from "@/lib/staff-navigation";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { MyContextNotes } from "@/components/MyContextNotes";
import { CHILD_SAFETY_REPORT_CATEGORY, reportCategoryLabel } from "@/lib/report-categories";

type Report = {
  id: string;
  category: string;
  status: string;
  outcome: string | null;
  moderator_note: string | null;
  details: string;
  created_at: string;
  target_type: string;
  target_handle: string | null;
  post_body: string | null;
};

export default function SafetyPage() {
  const { me } = useMe();
  const [phrase, setPhrase] = useState("");
  const [keywords, setKeywords] = useState<Array<{ id: string; phrase: string }>>([]);
  const [reports, setReports] = useState<Report[]>([]);

  async function load() {
    const [k, r] = await Promise.all([
      api<{ keywords: Array<{ id: string; phrase: string }> }>("/api/keywords"),
      api<{ reports: Report[] }>("/api/reports"),
    ]);
    setKeywords(k.keywords);
    setReports(r.reports);
  }

  useEffect(() => {
    if (me) load();
  }, [me]);

  if (!me) return null;
  return (
    <>
      <div className="topbar"><h1>Safety Center</h1></div>
      {canReviewContext(me) ? <section className="panel stack">
        <h2>Moderator tools</h2>
        <div className="row">
          <Link href="/moderation" className="ghost">Moderation queue</Link>
          <Link href="/context-review" className="ghost">Context reviews</Link>
        </div>
      </section> : null}
      <div className="panel">
        <p>Hard block hides content both ways and stops replies or mentions. Mute hides an account from your feeds. Keyword mutes filter matching posts.</p>
      </div>
      <div className="panel stack">
        <h2>Muted keywords</h2>
        <form className="row" onSubmit={async (e) => {
          e.preventDefault();
          await api("/api/keywords", { method: "POST", body: JSON.stringify({ phrase }) });
          setPhrase("");
          await load();
        }}>
          <input className="field" value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="Mute a word or phrase" />
          <button className="primary" type="submit">Mute</button>
        </form>
        {keywords.map((keyword) => (
          <div key={keyword.id} className="spread">
            <span>{keyword.phrase}</span>
            <button className="ghost" onClick={async () => {
              await api(`/api/keywords?id=${keyword.id}`, { method: "DELETE" });
              await load();
            }}>Remove</button>
          </div>
        ))}
      </div>
      <div className="panel stack">
        <h2>My reports</h2>
        {reports.length === 0 ? <p className="muted">You have not filed any reports.</p> : null}
        {reports.map((report) => (
          <div key={report.id} className="quote">
            <div className="spread">
              <b>{reportCategoryLabel(report.category)}</b>
              <span className="badge">{report.status}</span>
            </div>
            <p className="small">
              {report.category === CHILD_SAFETY_REPORT_CATEGORY ? "A restricted child safety report. Suspected content is not shown." : report.post_body ||
                (report.target_type === "post" ? "Post unavailable." : report.target_type === "podcast_episode" ? "Podcast recording report" : report.target_type === "message" ? `Direct message from @${report.target_handle ?? "deleted account"}` : `Profile @${report.target_handle}`)}
            </p>
            {report.outcome ? <p className="small">Outcome: {report.outcome}</p> : <p className="small muted">Waiting for a moderator review.</p>}
            {report.moderator_note ? <p className="small muted">Moderator note: {report.moderator_note}</p> : null}
          </div>
        ))}
      </div>
      <MyContextNotes />
    </>
  );
}
