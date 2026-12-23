"use client";

import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { PostCard, addReplyCount, updatePostList, type Post } from "@/components/PostCard";
import { Avatar } from "@/components/Avatar";
import { CanadianDiscovery } from "@/components/CanadianDiscovery";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

type Person = { handle: string; displayName: string; founderBadge?: boolean; bio: string; avatarColor: string; avatarUrl: string | null };

function SearchInner() {
  const { me } = useMe();
  const router = useRouter();
  const params = useSearchParams();
  const topic = params?.get("topic") ?? "";
  const initial = topic ? "#" + topic : (params?.get("q") ?? "");
  const [q, setQ] = useState(initial);
  const [people, setPeople] = useState<Person[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => setQ(initial), [initial]);

  const discoveryTopic = topic && q === initial ? topic : "";
  const accountId = me?.id;
  useEffect(() => {
    setPeople([]); setPosts([]); setError(""); setLoading(false);
    if (!accountId || !q.trim()) return;
    const controller = new AbortController();
    setLoading(true);
    const handle = setTimeout(() => {
      const path = discoveryTopic ? `/api/discovery?topic=${encodeURIComponent(discoveryTopic)}` : `/api/search?q=${encodeURIComponent(q)}`;
      api<{ people?: Person[]; posts: Post[] }>(path, { signal: controller.signal })
        .then((response) => {
          if (!controller.signal.aborted) { setPeople(response.people ?? []); setPosts(response.posts); }
        }).catch((err: Error) => {
          if (!controller.signal.aborted) setError(err.message);
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 250);
    return () => { controller.abort(); clearTimeout(handle); };
  }, [q, accountId, discoveryTopic]);

  if (!me) return null;
  return (
    <>
      <div className="topbar spread"><h1>Search</h1><Link href="/cabins" className="ghost">🛖 Cabins</Link></div>
      <div className="panel">
        <input className="field" aria-label="Search posts and accounts" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search posts and accounts" />
        {discoveryTopic ? <div className="row" style={{flexWrap: "wrap", justifyContent: "space-between"}}>
          <p className="small muted">Canadian topic · #{discoveryTopic}</p>
          <button type="button" className="ghost" onClick={() => { setQ(""); router.replace("/search", {scroll:false}); }}>Explore Canada</button>
        </div> : null}
      </div>
      {!q.trim() ? <CanadianDiscovery key={me.id} accountId={me.id} /> : null}
      {loading ? <p role="status" className="panel small muted">Searching…</p> : null}
      {error ? <p role="alert" className="panel error">{error}</p> : null}
      {!loading && !error && q.trim() && !people.length && !posts.length ? <p className="empty">No results found.</p> : null}
      {people.map((person) => (
        <Link key={person.handle} href={`/u/${person.handle}`} className="panel row">
          <Avatar name={person.displayName} color={person.avatarColor} src={person.avatarUrl} />
          <div>
            <b>{person.displayName}</b> <FounderBadge earned={person.founderBadge} />
            <div className="small muted">@{person.handle}</div>
            <div className="small">{person.bio}</div>
          </div>
        </Link>
      ))}
      {posts.map((post) => (
        <PostCard key={post.id} post={post}
          onReplyPosted={(reply) => setPosts((current) => current.map((item) => addReplyCount(item, reply.replyToId ?? "")))}
          onChange={(next) => setPosts((current) => updatePostList(current, next))} />
      ))}
    </>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="empty">Searching…</div>}>
      <SearchInner />
    </Suspense>
  );
}
