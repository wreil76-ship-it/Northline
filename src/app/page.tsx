"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { Composer } from "@/components/Composer";
import { PostCard, type Post } from "@/components/PostCard";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

type FollowStatus = "accepted" | "pending";

function HomeInner() {
  const { me } = useMe();
  const params = useSearchParams();
  const [tab, setTab] = useState<"latest" | "following">("latest");
  const [location, setLocation] = useState(params.get("location") || params.get("province") || "");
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

  async function load(nextTab = tab, nextLocation = location) {
    try {
      const query = nextLocation ? `&location=${encodeURIComponent(nextLocation)}` : "";
      const data = await api<{ posts: Post[] }>(`/api/feed?tab=${nextTab}${query}`);
      setPosts(data.posts);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    const next = params.get("location") || params.get("province") || "";
    setLocation(next);
    if (me) load(tab, next);
  }, [me, params, tab]);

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
          <button
            className={!location ? "active" : ""}
            onClick={() => {
              setLocation("");
              load(tab, "");
            }}
          >
            Anywhere
          </button>
          {location ? <button className="active">{location}</button> : null}
        </div>
      </div>
      <Composer
        quote={quote}
        defaultReplyControl={me.replyPolicy}
        onPosted={(post) => {
          setQuote(null);
          setPosts((current) => [post, ...current]);
        }}
      />
      {error ? <p className="panel error">{error}</p> : null}
      {followMessage ? <p className={followMessage.error ? "panel error" : "sr-only"}
        role={followMessage.error ? "alert" : "status"}>{followMessage.text}</p> : null}
      {posts.length === 0 ? (
        <div className="empty">
          {location
            ? "No posts from this location yet."
            : "The feed is quiet. Write the first post on Giv'er."}
        </div>
      ) : null}
      {posts.map((post) => (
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
