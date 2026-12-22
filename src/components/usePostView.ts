"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";

// Avoid duplicate requests while moving between views of the same post.
const reported = new Set<string>();

export function usePostView(postId: string, initial: number, viewer: string | null, eligible: boolean) {
  const header = useRef<HTMLDivElement>(null);
  const [latest, setLatest] = useState<{ postId: string; viewer: string; count: number } | null>(null);

  useEffect(() => {
    if (!viewer || !eligible || !header.current || !("IntersectionObserver" in window)) return;
    const id = viewer;
    const key = id + ":" + postId;
    if (reported.has(key)) return;
    const controller = new AbortController();
    let timer: number | undefined;
    let visible = false;
    let sent = false;

    function reconsider() {
      clearTimeout(timer);
      if (!visible || document.hidden || sent) return;
      timer = window.setTimeout(() => {
        if (document.hidden || !visible || reported.has(key)) return;
        sent = true;
        void api<{ viewCount: number }>("/api/posts/" + encodeURIComponent(postId) + "/view", {
          method: "POST", signal: controller.signal,
        }).then(({ viewCount }) => {
          if (controller.signal.aborted) return;
          if (reported.size >= 500) {
            const oldest = reported.values().next().value;
            if (oldest) reported.delete(oldest);
          }
          reported.add(key);
          setLatest({ postId, viewer: id, count: viewCount });
        }).catch(() => { sent = false; });
      }, 800);
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
      reconsider();
    }, { threshold: 0.5 });
    observer.observe(header.current);
    document.addEventListener("visibilitychange", reconsider);
    return () => {
      clearTimeout(timer);
      controller.abort();
      observer.disconnect();
      document.removeEventListener("visibilitychange", reconsider);
    };
  }, [postId, viewer, eligible]);

  const count = latest?.postId === postId && latest.viewer === viewer ? Math.max(initial, latest.count) : initial;
  return { header, count };
}
