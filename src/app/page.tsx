"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Composer } from "@/components/Composer";
import { PostCard, type Post } from "@/components/PostCard";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { PROVINCES } from "@/lib/provinces";

function HomeInner() {
  const { me } = useMe();
  const params = useSearchParams();
  const [tab, setTab] = useState<"latest" | "following">("latest");
  const [province, setProvince] = useState(params.get("province") || "ALL");
  const [posts, setPosts] = useState<Post[]>([]);
  const [quote, setQuote] = useState<Post | null>(null);
  const [error, setError] = useState("");

  async function load(nextTab = tab, nextProvince = province) {
    try {
      const data = await api<{ posts: Post[] }>(`/api/feed?tab=${nextTab}&province=${nextProvince}`);
      setPosts(data.posts);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    const next = params.get("province") || "ALL";
    setProvince(next);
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
          {PROVINCES.map((item) => (
            <button
              key={item.code}
              className={province === item.code ? "active" : ""}
              onClick={() => {
                setProvince(item.code);
                load(tab, item.code);
              }}
            >
              {item.code === "ALL" ? "All Canada" : item.code}
            </button>
          ))}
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
      {posts.length === 0 ? <div className="empty">No posts in this view yet.</div> : null}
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
