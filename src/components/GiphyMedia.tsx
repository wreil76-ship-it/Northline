"use client";

import { useEffect, useRef, useState } from "react";
import { getVisibleGif, type GiphyGif } from "@/lib/giphy-client";
import { giphyMediaUrl } from "@/lib/giphy-id";

export function GiphyCredit() {
  return <img className="giphy-attribution" src="/giphy-credit.png" alt="Powered by GIPHY" width="200" height="26" />;
}

export function GiphyMedia({ id, selected }: { id: string; selected?: GiphyGif }) {
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);
  const [seen, setSeen] = useState(false);
  const [reduce, setReduce] = useState(true);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [gif, setGif] = useState<GiphyGif | null>(selected ?? null);
  const [unavailable, setUnavailable] = useState(false);
  const [actualPlayback, setActualPlayback] = useState(false);
  const prefersPlayback = choice ?? !reduce;
  const shouldPlay = visible && prefersPlayback;

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => { setReduce(query.matches); setChoice(null); };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!frame.current || !("IntersectionObserver" in window)) {
      setSeen(true);
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      if (entry.isIntersecting) setSeen(true);
    }, { threshold: 0.1 });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (selected || !seen) return;
    let current = true;
    getVisibleGif(id)
      .then((value) => {
        if (!current) return;
        if (value) setGif(value);
        else setUnavailable(true);
      })
      .catch(() => { if (current) setUnavailable(true); });
    return () => { current = false; };
  }, [id, seen, selected]);

  const still = giphyMediaUrl(gif?.images?.fixed_width_still?.url ?? gif?.images?.original_still?.url);
  const clip = giphyMediaUrl(gif?.images?.fixed_width?.mp4) ?? giphyMediaUrl(gif?.images?.original_mp4?.mp4);
  const animated = giphyMediaUrl(gif?.images?.fixed_width?.url) ?? giphyMediaUrl(gif?.images?.original?.url);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    player.muted = true;
    if (shouldPlay) void player.play().catch(() => setActualPlayback(false));
    else player.pause();
  }, [clip, shouldPlay]);

  function toggle() {
    if (clip && video.current && !actualPlayback && visible) {
      setChoice(true);
      void video.current.play().catch(() => setActualPlayback(false));
    } else {
      setChoice(!(clip ? actualPlayback : shouldPlay));
    }
  }

  return (
    <div className="giphy-media" ref={frame}>
      {gif && clip ? <video ref={video} muted loop playsInline preload={seen ? "metadata" : "none"}
        src={clip} poster={still} aria-label={gif.title || "GIF"}
        onPlay={() => setActualPlayback(true)} onPause={() => setActualPlayback(false)} /> :
        gif && (shouldPlay ? animated || still : still) ?
        <img src={shouldPlay ? animated || still : still} alt={gif.title || "GIF"} /> :
        <p className="small muted giphy-placeholder">{unavailable ? "GIF unavailable." : gif ? (animated ? "GIF paused." : "GIF unavailable.") : "GIF"}</p>}
      {gif && (clip || animated) ? <button type="button" className="ghost giphy-play" onClick={toggle}>
        {(clip ? actualPlayback : shouldPlay) ? "Pause GIF" : "Play GIF"}
      </button> : null}
      <GiphyCredit />
    </div>
  );
}
