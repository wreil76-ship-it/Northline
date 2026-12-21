"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Composer } from "@/components/Composer";
import { PostCard, type Post } from "@/components/PostCard";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

export default function ThreadPage() {
  const { me } = useMe();
  const id = useParams<{ id: string }>()?.id;
  const [post, setPost] = useState<Post | null>(null);
  const [replies, setReplies] = useState<Post[]>([]);
  const [error, setError] = useState("");

  async function load() {
    if (!id) return;
    try {
      const data = await api<{ post: Post; replies: Post[] }>(`/api/posts/${encodeURIComponent(id)}`);
      setPost(data.post);
      setReplies(data.replies);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    if (me) load();
  }, [me, id]);

  if (!me) return null;
  return (
    <>
      <div className="topbar"><h1>Thread</h1></div>
      {error ? <p className="panel error">{error}</p> : null}
      {post ? (
        <PostCard
          post={post}
          onChange={setPost}
        />
      ) : null}
      {post ? (
        <Composer
          replyToId={post.id}
          defaultReplyControl={me.replyPolicy}
          onPosted={(reply) => {
            setReplies((current) => [...current, reply]);
            setPost((current) => (current ? { ...current, replyCount: current.replyCount + 1 } : current));
          }}
        />
      ) : null}
      {replies.map((reply) => (
        <PostCard
          key={reply.id}
          post={reply}
          onChange={(next) => setReplies((current) => current.map((item) => (item.id === next.id ? next : item)))}
        />
      ))}
    </>
  );
}
