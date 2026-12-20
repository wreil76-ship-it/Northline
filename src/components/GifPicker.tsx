"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";

type Gif = {
  id: string;
  title: string;
  previewUrl: string;
  width: number;
  height: number;
};

type GifList = {
  configured: boolean;
  gifs: Gif[];
  message?: string;
};

export function GifPicker({
  onClose,
  onSelect,
}: {
  onClose: () => void;
  onSelect: (gif: Gif) => void;
}) {
  const [query, setQuery] = useState("");
  const [gifs, setGifs] = useState<Gif[]>([]);
  const [configured, setConfigured] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    const handle = setTimeout(() => {
      const path = query.trim()
        ? `/api/giphy/search?q=${encodeURIComponent(query.trim())}`
        : "/api/giphy/trending";
      setLoading(true);
      setError("");
      api<GifList>(path)
        .then((data) => {
          if (cancelled) return;
          setConfigured(data.configured);
          setGifs(data.gifs ?? []);
          setMessage(data.message ?? "");
        })
        .catch((err: Error) => {
          if (cancelled) return;
          setError(err.message);
          setGifs([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, query.trim() ? 250 : 0);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [query]);

  return (
    <div className="gif-backdrop" onClick={onClose}>
      <div
        className="gif-picker"
        role="dialog"
        aria-modal="true"
        aria-label="GIF picker"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="spread">
          <h2>GIFs</h2>
          <button className="ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>
        {configured ? (
          <input
            className="field"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search GIFs"
            autoFocus
          />
        ) : null}
        {!configured ? (
          <p className="privacy-note">
            {message ||
              "GIF search will turn on once GIPHY_API_KEY is set on the server. You can still upload images and GIFs."}
          </p>
        ) : null}
        {configured && !query.trim() ? <p className="small muted">Trending</p> : null}
        {error ? <p className="small error">{error}</p> : null}
        {configured && loading ? <p className="small muted">Loading GIFs</p> : null}
        {configured && !loading && gifs.length === 0 && !error ? (
          <p className="small muted">No GIFs found.</p>
        ) : null}
        {configured ? (
          <div className="gif-grid">
            {gifs.map((gif) => (
              <button
                key={gif.id}
                type="button"
                className="gif-tile"
                onClick={() => onSelect(gif)}
                aria-label={gif.title || "Attach GIF"}
              >
                <img src={gif.previewUrl} alt={gif.title || "GIF preview"} />
              </button>
            ))}
          </div>
        ) : null}
        <p className="small muted gif-credit">Powered by GIPHY</p>
      </div>
    </div>
  );
}
