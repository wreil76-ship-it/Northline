"use client";

import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { CHILD_SAFETY_REPORT_CATEGORY, CHILD_SAFETY_REPORT_WARNING, REPORT_CATEGORIES } from "@/lib/report-categories";
import { canTranslateOnDevice, translateOnDevice } from "@/lib/dm-browser";
import { DM_READ_EVENT } from "@/lib/dm-notifications";
import { DM_LANGUAGES, DM_MAX, isDmLanguage, type DirectMessage, type DmLanguage, type DmPerson } from "@/lib/dm-types";

type Thread = { messages: DirectMessage[]; person: DmPerson; canSend: boolean; older: boolean; serverTranslation: boolean };

export default function ThreadPage() {
  const handle = useParams<{ handle: string }>()?.handle;
  const { me } = useMe();
  return me && handle ? <ThreadView key={`${me.id}:${handle}`} handle={handle} incomingOff={me.dmPolicy === "off"} /> : null;
}

function ThreadView({ handle, incomingOff }: { handle: string; incomingOff: boolean }) {
  const endpoint = `/api/messages/${encodeURIComponent(handle)}`;
  const [thread, setThread] = useState<Thread | null>(null);
  const [previous, setPrevious] = useState<DirectMessage[]>([]);
  const [hasEarlier, setHasEarlier] = useState<boolean | null>(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [local, setLocal] = useState(false);
  const [translateId, setTranslateId] = useState("");
  const [source, setSource] = useState<DmLanguage | "auto">("auto");
  const [target, setTarget] = useState<DmLanguage>("en");
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translationError, setTranslationError] = useState("");
  const [translated, setTranslated] = useState<Record<string, string>>({});
  const [reportId, setReportId] = useState("");
  const [reporting, setReporting] = useState(false);
  const [category, setCategory] = useState("harassment");
  const [details, setDetails] = useState("");
  const [reportError, setReportError] = useState("");
  const [reported, setReported] = useState<string[]>([]);
  const [blockConfirm, setBlockConfirm] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const requestVersion = useRef(0);
  const mounted = useRef(false);

  async function refresh(quiet = false) {
    const version = ++requestVersion.current;
    try {
      const data = await api<Thread>(endpoint, { cache: "no-store" });
      if (mounted.current && version === requestVersion.current) setThread(data);
    } catch (err) {
      if (!quiet && mounted.current && version === requestVersion.current) setError((err as Error).message);
    }
  }

  useEffect(() => {
    mounted.current = true;
    setLocal(canTranslateOnDevice());
    const language = navigator.language.toLowerCase().split("-")[0];
    if (isDmLanguage(language)) setTarget(language);
    void refresh();
    const poll = () => { if (!document.hidden) void refresh(true); };
    const timer = window.setInterval(poll, 12000);
    document.addEventListener("visibilitychange", poll);
    return () => { mounted.current = false; requestVersion.current++; clearInterval(timer); document.removeEventListener("visibilitychange", poll); };
  }, [endpoint]);

  const readThrough = useRef("");
  const latestIncoming = (thread?.messages.findLast((message) => message.unread)
    ?? previous.findLast((message) => message.unread))?.id;
  const [readRetry, setReadRetry] = useState(0);
  useEffect(() => {
    if (!latestIncoming || readThrough.current === latestIncoming) return;
    const through = latestIncoming;
    const controller = new AbortController();
    let timer: number | undefined;
    let pending = false;
    function markRead() {
      if (document.hidden || pending || readThrough.current === through) return;
      pending = true;
      void api(endpoint, { method: "PATCH", body: JSON.stringify({ through }), signal: controller.signal })
        .then(() => {
          if (controller.signal.aborted) return;
          readThrough.current = through;
          window.dispatchEvent(new Event(DM_READ_EVENT));
        })
        .catch(() => {
          if (!controller.signal.aborted) timer = window.setTimeout(() => setReadRetry((n) => n + 1), 12000);
        })
        .finally(() => { pending = false; });
    }
    markRead();
    document.addEventListener("visibilitychange", markRead);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", markRead);
    };
  }, [endpoint, latestIncoming, readRetry]);

  const messages = [...new Map([...previous, ...(thread?.messages ?? [])].map((message) => [message.id, message])).values()];
  async function loadEarlier() {
    if (!messages.length || loadingOlder) return;
    setLoadingOlder(true);
    setError("");
    try {
      const data = await api<Thread>(`${endpoint}?before=${encodeURIComponent(messages[0].id)}`, { cache: "no-store" });
      setPrevious((items) => [...data.messages, ...items, ...(thread?.messages ?? [])]);
      setHasEarlier(data.older);
    } catch (err) { setError((err as Error).message); }
    finally { setLoadingOlder(false); }
  }

  async function send() {
    if (busy || !draft.trim() || !thread?.canSend) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const data = await api<{ message: DirectMessage }>(endpoint, { method: "POST", body: JSON.stringify({ body: draft }) });
      // Use the server’s committed message even if the subsequent refresh fails.
      setThread((current) => current ? { ...current, messages: [...current.messages.filter((m) => m.id !== data.message.id), data.message] } : current);
      setDraft("");
      setStatus("Message sent.");
      void refresh(true);
    } catch (err) { setError((err as Error).message); void refresh(true); }
    finally { setBusy(false); }
  }

  async function translate(message: DirectMessage) {
    if (translationBusy) return;
    setTranslationBusy(true);
    setTranslationError("");
    try {
      const result = local
        ? await translateOnDevice(message.body, source, target)
        : (await api<{ text: string }>("/api/message-translation", {
            method: "POST", body: JSON.stringify({ id: message.id, source, target }),
          })).text;
      setTranslated((items) => ({ ...items, [message.id]: result }));
      setTranslateId("");
    } catch (err) {
      setTranslationError((err as Error).message || "Could not translate this message.");
    } finally { setTranslationBusy(false); }
  }

  async function submitReport(id: string) {
    if (reporting) return;
    setReporting(true);
    setReportError("");
    try {
      await api("/api/reports", { method: "POST", body: JSON.stringify({ targetType: "message", messageId: id, category, details: category === CHILD_SAFETY_REPORT_CATEGORY ? "" : details }) });
      setReported((items) => [...items, id]);
      setReportId("");
      setDetails("");
      setStatus("Report sent. Check Safety Center for the outcome.");
    } catch (err) { setReportError((err as Error).message); }
    finally { setReporting(false); }
  }

  async function block() {
    if (blockBusy) return;
    setBlockBusy(true);
    setError("");
    try {
      await api(`/api/users/${encodeURIComponent(handle)}/relate`, { method: "POST", body: JSON.stringify({ action: "block" }) });
      setThread((current) => current ? { ...current, canSend: false } : current);
      setBlockConfirm(false);
      setStatus("Account blocked.");
      window.dispatchEvent(new Event(DM_READ_EVENT));
      void refresh(true);
    } catch (err) { setError((err as Error).message); }
    finally { setBlockBusy(false); }
  }

  return (
    <>
      <div className="topbar spread"><h1>Direct messages</h1><Link href="/messages" className="ghost">Inbox</Link></div>
      {!thread && !error ? <p className="empty" role="status">Opening conversation…</p> : null}
      {error && !thread ? <p className="panel error" role="alert">{error} <button className="ghost" onClick={() => { setError(""); void refresh(); }}>Retry</button></p> : null}
      {thread ? <>
        <div className="panel stack">
          <div className="spread dm-header">
            <Link href={`/u/${encodeURIComponent(thread.person.handle)}`} className="row">
              <Avatar name={thread.person.displayName} src={thread.person.avatarUrl} color={thread.person.avatarColor} />
              <span className="dm-name"><b>{thread.person.displayName}</b> <FounderBadge earned={thread.person.founderBadge} /> <span className="small muted">@{thread.person.handle}</span></span>
            </Link>
            {messages.length ? <button type="button" className="ghost" onClick={() => setBlockConfirm(!blockConfirm)} aria-expanded={blockConfirm}>Block account</button> : null}
          </div>
          {blockConfirm ? <div className="stack">
            <p className="small">Blocking prevents both of you from sending new messages to each other.</p>
            <div className="row"><button className="danger" disabled={blockBusy} onClick={block}>Confirm block</button>
              <button className="ghost" disabled={blockBusy} onClick={() => setBlockConfirm(false)}>Cancel</button></div>
          </div> : null}
          {incomingOff ? <p className="small muted">Receiving messages is off. Turn it back on under <Link href="/settings">Privacy</Link> if you want replies.</p> : null}
          <p className="small muted">Only participants can open this chat in Giv’er. A report shares the selected message with moderators.</p>
        </div>
        {(hasEarlier ?? thread.older) ? <div className="panel"><button className="ghost" onClick={loadEarlier} disabled={loadingOlder}>{loadingOlder ? "Loading…" : "Load earlier messages"}</button></div> : null}
        {messages.length === 0 ? <p className="empty">No messages yet.</p> : null}
        <ol className="dm-list" aria-label="Conversation">
          {messages.map((message) => <li className={`dm-message${message.outgoing ? " outgoing" : ""}`} key={message.id}>
            <div className="dm-meta small muted"><span>{message.outgoing ? "You" : thread.person.displayName}</span>
              <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time></div>
            <p className="dm-body" dir="auto">{message.body}</p>
            {translated[message.id] ? <div className="dm-translation" aria-live="polite">
              <strong className="small">Machine translation</strong>
              <p className="dm-body" dir="auto">{translated[message.id]}</p>
              <button className="ghost small" onClick={() => setTranslated((items) => { const next = { ...items }; delete next[message.id]; return next; })}>Hide translation</button>
            </div> : null}
            <div className="row dm-tools">
              {!translated[message.id] ? <button className="ghost small" disabled={translationBusy}
                aria-expanded={translateId === message.id}
                onClick={() => { setTranslateId(translateId === message.id ? "" : message.id); setTranslationError(""); }}>Translate</button> : null}
              {!message.outgoing ? <button type="button" className="ghost small" disabled={reporting || reported.includes(message.id)}
                aria-expanded={reportId === message.id}
                onClick={() => { setReportId(reportId === message.id ? "" : message.id); setReportError(""); setDetails(""); }}>
                {reported.includes(message.id) ? "Reported" : "Report"}</button> : null}
            </div>
            {translateId === message.id ? local || thread.serverTranslation ? (
              <form className="stack" onSubmit={(event) => { event.preventDefault(); void translate(message); }}>
                <p className="small muted">{local ? "Translation runs on your device." : "Translate only this message on Giv’er’s translation service."}</p>
                <label>Original language<select className="field" value={source} onChange={(event) => setSource(event.target.value as DmLanguage | "auto")}>
                  <option value="auto">Detect automatically</option>
                  {Object.entries(DM_LANGUAGES).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
                </select></label>
                <label>Translate to<select className="field" value={target} onChange={(event) => setTarget(event.target.value as DmLanguage)}>
                  {Object.entries(DM_LANGUAGES).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
                </select></label>
                <button type="submit" className="primary" disabled={translationBusy}>{translationBusy ? "Translating…" : "Translate message"}</button>
                {translationError ? <p className="error small" role="alert">{translationError}</p> : null}
              </form>
            ) : <p className="small muted">Translation is not available in this browser yet.</p> : null}
            {reportId === message.id ? <form className="stack" onSubmit={(event) => { event.preventDefault(); void submitReport(message.id); }}>
              <p className="small muted">{category === CHILD_SAFETY_REPORT_CATEGORY ? CHILD_SAFETY_REPORT_WARNING : "Only this message and your optional details will be shared with moderators, not the conversation."}</p>
              <label>Reason<select className="field" value={category} onChange={(event) => setCategory(event.target.value)}>
                {REPORT_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              {category !== CHILD_SAFETY_REPORT_CATEGORY ? <label>Details, optional<textarea className="field" maxLength={500} value={details} onChange={(event) => setDetails(event.target.value)} /></label> : null}
              <button className="primary" type="submit" disabled={reporting}>{reporting ? "Reporting…" : "Send report"}</button>
              {reportError ? <p className="error small" role="alert">{reportError}</p> : null}
            </form> : null}
          </li>)}
        </ol>
        <div className="panel stack">
          {thread.canSend ? <form className="stack" onSubmit={(event) => { event.preventDefault(); void send(); }}>
            <label htmlFor="dm-compose">Write a message</label>
            <textarea className="field" id="dm-compose" rows={3} maxLength={DM_MAX} value={draft}
              onChange={(event) => setDraft(event.target.value)} disabled={busy} />
            <div className="spread"><span className="small muted">{draft.length}/{DM_MAX}</span>
              <button type="submit" disabled={busy || !draft.trim()} className="primary">{busy ? "Sending…" : "Send message"}</button></div>
          </form> : <p className="small muted">New messages can’t be sent to this account.</p>}
          {error ? <p className="error" role="alert">{error}</p> : null}
          {status ? <p className="ok" role="status">{status}</p> : null}
        </div>
      </> : null}
    </>
  );
}
