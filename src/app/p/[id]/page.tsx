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
  if (!me || !id) return null;
  return <ThreadContent key={me.id + ":" + id} id={id} replyPolicy={me.replyPolicy} />;
}

function ThreadContent({ id, replyPolicy }: { id: string; replyPolicy: string }) {
  const [post, setPost] = useState<Post | null>(null);
  const [parent, setParent] = useState<Post | null>(null);
  const [replies, setReplies] = useState<Post[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    setPost(null);
    setParent(null);
    setReplies([]);
    setError("");
    const controller = new AbortController();
    void api<{ post: Post; parent: Post | null; replies: Post[] }>(
      `/api/posts/${encodeURIComponent(id)}`, { signal: controller.signal, cache: "no-store" },
    ).then((data) => {
      if (controller.signal.aborted) return;
      setParent(data.parent);
      setPost(data.post);
      setReplies(data.replies);
    }).catch((err: Error) => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [id]);
  return (
    <>
      <div className="topbar"><h1>Thread</h1></div>
      {error ? <p className="panel error">{error}</p> : null}
      {post?.replyToId ? (
        parent ? (
          <section aria-label="Original post">
            <div className="panel small muted">Original post</div>
            <PostCard post={parent} onChange={setParent} />
            <div className="panel small muted">Reply</div>
          </section>
        ) : <div className="panel small muted">Original post unavailable</div>
      ) : null}
      {post ? (
        <PostCard
          post={post}
          onChange={setPost}
        />
      ) : null}
      {post ? (
        <Composer
          replyToId={post.id}
          defaultReplyControl={replyPolicy}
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
