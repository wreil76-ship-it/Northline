"use client";

import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { api } from "@/lib/client";

type Person = { id: string; handle: string; displayName: string; founderBadge?: boolean; avatarColor: string; avatarUrl: string | null };
type Discovery = { tags: Array<{ tag: string }>; people: Person[] };

export function CanadianDiscovery({ accountId }: { accountId: string }) {
  const [data, setData] = useState<Discovery | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError(false);
    api<Discovery>("/api/discovery", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [accountId, revision]);

  return (
    <section aria-label="Discover Canada" className="panel">
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <h2>Discover Canada 🇨🇦</h2>
        <button className="ghost" type="button" onClick={() => setRevision((n) => n + 1)}>Refresh</button>
      </div>
      <p className="small muted">Public activity from members who shared a Canadian location. No GPS or follower-list data is used.</p>
      {error ? <p role="alert" className="small error">Couldn’t load discovery. Try Refresh.</p> : !data ? <p role="status" className="small muted">Loading discovery…</p> : <>
        <h3>Trending topics</h3>
        {data.tags.length === 0 ? <p className="small muted">The Campfire is still warming up. Topics appear when at least three established accounts post about them.</p> :
          <div className="chips" style={{ flexWrap: "wrap" }}>
            {data.tags.map(({ tag }) => <Link className="badge" key={tag} href={`/search?topic=${encodeURIComponent(tag)}`} style={{ overflowWrap: "anywhere", maxWidth: "100%" }}>#{tag}</Link>)}
          </div>}
        <h3>Suggested accounts</h3>
        {data.people.length === 0 ? <p className="small muted">No suggestions yet. Check back as Giv’er grows.</p> :
          data.people.map((person) => <Link key={person.id} href={`/u/${person.handle}`} className="row" style={{ padding: "8px 0" }}>
            <Avatar name={person.displayName} color={person.avatarColor} src={person.avatarUrl} />
            <div style={{ minWidth: 0, overflowWrap: "anywhere" }}><b>{person.displayName}</b> <FounderBadge earned={person.founderBadge} /><div className="small muted">@{person.handle}</div></div>
          </Link>)}
        <p className="small muted">Suggestions rotate daily. Tap an account to view its profile and choose whether to follow.</p>
      </>}
    </section>
  );
}
