"use client";

import { useEffect, useState } from "react";
import { PostCard, type Post } from "@/components/PostCard";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

export default function BookmarksPage() {
  const { me } = useMe();
  const [posts, setPosts] = useState<Post[]>([]);
  useEffect(() => {
    if (!me) return;
    api<{ posts: Post[] }>("/api/bookmarks").then((data) => setPosts(data.posts));
  }, [me]);
  if (!me) return null;
  return (
    <>
      <div className="topbar"><h1>Bookmarks</h1></div>
      {posts.length === 0 ? <div className="empty">No bookmarks yet.</div> : null}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} onChange={(next) => setPosts((current) => current.map((item) => (item.id === next.id ? next : item)))} />
      ))}
    </>
  );
}
