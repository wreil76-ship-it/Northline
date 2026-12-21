"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { Composer } from "@/components/Composer";
import { PostCard, type Post } from "@/components/PostCard";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

type FollowStatus = "accepted" | "pending";

function HomeInner() {
  const { me } = useMe();
  const params = useSearchParams();
  const router = useRouter();
  const [tab, setTab] = useState<"latest" | "following">("latest");
  const location = params?.get("location") || params?.get("province") || "";
  const canadaOnly = params?.get("scope") === "canada";
  const [loading, setLoading] = useState(true);
  const [feedRevision, setFeedRevision] = useState(0);
  const [posts, setPosts] = useState<Post[]>([]);
  const [quote, setQuote] = useState<Post | null>(null);
  const [error, setError] = useState("");
  const [followStatus, setFollowStatus] = useState<Record<string, FollowStatus>>({});
  const [following, setFollowing] = useState<Set<string>>(new Set());
  const locked = useRef(new Set<string>());
  const [followMessage, setFollowMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function follow(handle: string) {
    if (locked.current.has(handle)) return;
    locked.current.add(handle);
    setFollowing(new Set(locked.current));
    setFollowMessage(null);
    try {
      const result = await api<{ status: FollowStatus }>(`/api/users/${encodeURIComponent(handle)}/relate`, {
        method: "POST",
        body: JSON.stringify({ action: "follow" }),
      });
      setFollowStatus((current) => ({ ...current, [handle]: result.status }));
      setFollowMessage({ text: result.status === "pending" ? `Follow request sent to @${handle}.` : `You’re now following @${handle}.`, error: false });
    } catch (err) {
      setFollowMessage({ text: (err as Error).message, error: true });
    } finally {
      locked.current.delete(handle);
      setFollowing(new Set(locked.current));
    }
  }

  function followAction(post: Post, ownHandle: string) {
    const { handle } = post.author;
    if (handle === ownHandle || post.hidden || post.removed) return null;
    const status = followStatus[handle] ?? post.author.followStatus;
    if (status) return <span className="badge">{status === "accepted" ? "Following" : "Requested"}</span>;
    const isBusy = following.has(handle);
    return <button className="ghost quick-follow" type="button" disabled={isBusy}
      aria-label={`Follow @${handle}`} onClick={() => void follow(handle)}>
      {isBusy ? "Following…" : "Follow"}
    </button>;
  }

  function setScope(canada: boolean) {
    if (canada === canadaOnly && !location) return;
    const next = new URLSearchParams(params?.toString());
    next.delete("location");
    next.delete("province");
    if (canada) next.set("scope", "canada");
    else next.delete("scope");
    const query = next.toString();
    router.replace(query ? `/\?${query}` : "/", { scroll: false });
  }

  useEffect(() => {
    if (!me) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ tab });
    if (canadaOnly) query.set("scope", "canada");
    if (location) query.set("location", location);
    setLoading(true);
    setError("");
    api<{ posts: Post[] }>(`/api/feed?${query.toString()}`, { signal: controller.signal })
      .then(({ posts }) => { if (!controller.signal.aborted) setPosts(posts); })
      .catch((err: Error) => {
        if (!controller.signal.aborted) { setPosts([]); setError(err.message); }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [me, tab, location, canadaOnly, feedRevision]);

  if (!me) return null;

  return (
    <>
      <div className="topbar">
        <h1>Home</h1>
        <div className="tabs">
          <button className={tab === "latest" ? "active" : ""} onClick={() => setTab("latest")}>Latest</button>
          <button className={tab === "following" ? "active" : ""} onClick={() => setTab("following")}>Following</button>
        </div>
      </div>
      <div className="panel">
        <div className="chips">
          <button type="button" className={!location && !canadaOnly ? "active" : ""}
            aria-pressed={!location && !canadaOnly} onClick={() => setScope(false)}>Anywhere</button>
          <button type="button" className={canadaOnly ? "active" : ""}
            aria-pressed={canadaOnly} onClick={() => setScope(true)}>🇨🇦 Canada only</button>
          {location ? <span className="badge">{location}</span> : null}
        </div>
        {canadaOnly ? <p className="small muted">Shows posts with a Canadian location shared by the author. No GPS used.</p> : null}
      </div>
      <Composer
        quote={quote}
        defaultReplyControl={me.replyPolicy}
        onPosted={() => {
          setQuote(null);
          setFeedRevision((value) => value + 1);
        }}
      />
      {error ? <p className="panel error">{error}</p> : null}
      {followMessage ? <p className={followMessage.error ? "panel error" : "sr-only"}
        role={followMessage.error ? "alert" : "status"}>{followMessage.text}</p> : null}
      {loading ? <div className="empty" role="status">Loading feed…</div> : null}
      {!loading && !error && posts.length === 0 ? (
        <div className="empty">
          {canadaOnly ? "No posts with a Canadian location here yet. Switch to Anywhere to see more."
            : location ? "No posts from this location yet." : "The feed is quiet. Write the first post on Giv’er."}
        </div>
      ) : null}
      {!loading && posts.map((post) => (
        <PostCard
          key={`${post.id}-${post.boostedBy ?? "orig"}`}
          post={post}
          onQuote={setQuote}
          authorAction={followAction(post, me.handle)}
          onChange={(next) => setPosts((current) => current.map((item) => (item.id === next.id ? { ...next, boostedBy: item.boostedBy } : item)))}
        />
      ))}
    </>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="empty">Loading the square…</div>}>
      <HomeInner />
    </Suspense>
  );
}
