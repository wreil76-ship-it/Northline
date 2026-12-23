"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PostCard, addReplyCount, applyPostUpdate, updatePostList, type Post } from "@/components/PostCard";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";

export default function ThreadPage() {
  const { me } = useMe();
  const id = useParams<{ id: string }>()?.id;
  if (!me || !id) return null;
  return <ThreadContent key={me.id + ":" + id} id={id} />;
}

function ThreadContent({ id }: { id: string }) {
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
  function onChange(next: Post) {
    setPost((current) => current ? {
      ...applyPostUpdate(current, next),
      ...(next.removed && next.replyToId === current.id && next.id !== current.id
        ? { replyCount: Math.max(0, current.replyCount - 1) } : {}),
    } : current);
    setParent((current) => current && current.id === next.id && next.removed ? null
      : current ? applyPostUpdate(current, next) : current);
    setReplies((current) => updatePostList(current, next));
  }

  function onReplyPosted(reply: Post) {
    const parentId = reply.replyToId;
    if (!parentId) return;
    setPost((current) => current ? addReplyCount(current, parentId) : current);
    setParent((current) => current ? addReplyCount(current, parentId) : current);
    setReplies((current) => {
      // A nested reply belongs to the clicked reply's own thread. Never place
      // it among the original post's direct replies.
      const updated = current.map((item) => addReplyCount(item, parentId));
      if (parentId !== id || updated.some((item) => item.id === reply.id)) return updated;
      return [...updated, reply];
    });
  }

  return (
    <>
      <div className="topbar"><h1>Thread</h1></div>
      {error ? <p className="panel error">{error}</p> : null}
      {post?.replyToId ? (
        parent ? (
          <section aria-label="Original post">
            <div className="panel small muted">Original post</div>
            <PostCard post={parent} onChange={onChange} onReplyPosted={onReplyPosted} />
            <div className="panel small muted">Reply</div>
          </section>
        ) : <div className="panel small muted">Original post unavailable</div>
      ) : null}
      {post ? (
        <PostCard
          post={post}
          onChange={onChange}
          onReplyPosted={onReplyPosted}
          replyInitiallyOpen
        />
      ) : null}
      {replies.map((reply) => (
        <PostCard
          key={reply.id}
          post={reply}
          onChange={onChange}
          onReplyPosted={onReplyPosted}
        />
      ))}
    </>
  );
}
