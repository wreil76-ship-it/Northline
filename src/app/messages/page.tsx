"use client";

import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import type { DmInboxEntry } from "@/lib/dm-types";

export default function MessagesPage() {
  const { me } = useMe();
  const router = useRouter();
  const [entries, setEntries] = useState<DmInboxEntry[] | null>(null);
  const [handle, setHandle] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!me?.id) return;
    let stopped = false;
    const poll = async () => {
      if (document.hidden) return;
      try {
        const data = await api<{ conversations: DmInboxEntry[] }>("/api/messages", { cache: "no-store" });
        if (!stopped) { setEntries(data.conversations); setError(""); }
      } catch (err) {
        if (!stopped) setError((err as Error).message);
      }
    };
    void poll();
    const timer = window.setInterval(poll, 15000);
    document.addEventListener("visibilitychange", poll);
    return () => { stopped = true; clearInterval(timer); document.removeEventListener("visibilitychange", poll); };
  }, [me?.id, retry]);

  return (
    <>
      <div className="topbar spread"><h1>Messages</h1><Link className="ghost" href="/settings">Message privacy</Link></div>
      <div className="panel stack">
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const name = handle.trim().replace(/^@/, "").toLowerCase();
          if (/^[a-z0-9._]{3,20}$/.test(name)) router.push(`/messages/${encodeURIComponent(name)}`);
          else setError("Enter an exact @handle.");
        }}>
          <label htmlFor="dm-start">New message</label>
          <div className="row dm-new">
            <input value={handle} onChange={(event) => setHandle(event.target.value)} className="field" id="dm-start"
              placeholder="@handle" maxLength={21} autoCapitalize="none" autoCorrect="off" />
            <button type="submit" className="primary">Open chat</button>
          </div>
        </form>
        <p className="small muted">You can also tap Message on someone’s profile.</p>
        {me?.dmPolicy === "off" ? <p className="small muted">Incoming direct messages are off.</p> : null}
      </div>
      {error ? <p className="panel error" role="alert">{error} <button className="ghost" onClick={() => setRetry(retry + 1)}>Retry</button></p> : null}
      {!error && entries === null ? <p className="empty" role="status">Loading messages…</p> : null}
      {entries?.length === 0 ? <p className="empty">No conversations yet.</p> : null}
      {entries?.length ? <nav aria-label="Recent conversations">
        {entries.map((person) => <Link className="follow-list-person" key={person.handle} href={`/messages/${encodeURIComponent(person.handle)}`}>
          <Avatar name={person.displayName} color={person.avatarColor} src={person.avatarUrl} />
          <span className="dm-name"><b>{person.displayName}</b> <FounderBadge earned={person.founderBadge} /> <span className="small muted">@{person.handle}</span>{person.unread ? <span className="dm-badge">New</span> : null}</span>
          <time className="small muted dm-time" dateTime={person.updatedAt}>{new Date(person.updatedAt).toLocaleDateString()}</time>
        </Link>)}
      </nav> : null}
    </>
  );
}
