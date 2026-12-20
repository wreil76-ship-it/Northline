"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Composer } from "@/components/Composer";
import { PostCard, type Post } from "@/components/PostCard";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

function HomeInner() {
  const { me } = useMe();
  const params = useSearchParams();
  const [tab, setTab] = useState<"latest" | "following">("latest");
  const [location, setLocation] = useState(params.get("location") || params.get("province") || "");
  const [posts, setPosts] = useState<Post[]>([]);
  const [quote, setQuote] = useState<Post | null>(null);
  const [error, setError] = useState("");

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
