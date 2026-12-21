"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { PostCard, type Post } from "@/components/PostCard";
import { Avatar } from "@/components/Avatar";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

function SearchInner() {
  const { me } = useMe();
  const params = useSearchParams();
  const initial = params?.get("q") ?? "";
  const [q, setQ] = useState(initial);
  const [people, setPeople] = useState<Array<{ handle: string; displayName: string; bio: string; avatarColor: string; avatarUrl: string | null }>>([]);
  const [posts, setPosts] = useState<Post[]>([]);

  async function run(value: string) {
    if (!value.trim()) {
      setPeople([]);
      setPosts([]);
      return;
    }
    const data = await api<{ people: typeof people; posts: Post[] }>(`/api/search?q=${encodeURIComponent(value)}`);
    setPeople(data.people);
    setPosts(data.posts);
  }

  useEffect(() => {
    setQ(initial);
    if (me) run(initial);
  }, [me, initial]);

  useEffect(() => {
    if (!me) return;
    const handle = setTimeout(() => run(q), 250);
    return () => clearTimeout(handle);
  }, [q, me]);

  if (!me) return null;
  return (
    <>
      <div className="topbar"><h1>Search</h1></div>
      <div className="panel">
        <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search posts and accounts" />
      </div>
      {people.map((person) => (
        <Link key={person.handle} href={`/u/${person.handle}`} className="panel row">
          <Avatar name={person.displayName} color={person.avatarColor} src={person.avatarUrl} />
          <div>
            <b>{person.displayName}</b>
            <div className="small muted">@{person.handle}</div>
            <div className="small">{person.bio}</div>
          </div>
        </Link>
      ))}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} onChange={(next) => setPosts((current) => current.map((item) => (item.id === next.id ? next : item)))} />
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
