"use client";

import { useEffect, useState } from "react";
import { gifClient, isAllowedGif, type GiphyGif } from "@/lib/giphy-client";
import { GIPHY_RATING, giphyMediaUrl, isGiphyId } from "@/lib/giphy-id";
import { CommunityGifLibrary } from "./CommunityGifLibrary";
import type {CommunityGif} from "./CommunityGifAttachment";
import {api} from "@/lib/client";
import { GiphyCredit } from "./GiphyMedia";

export function GifPicker({onClose,onSelect,onCommunitySelect}:{onClose:()=>void;onSelect:(gif:GiphyGif)=>void;onCommunitySelect:(gif:CommunityGif)=>void}){
 const [enabled,setEnabled]=useState<boolean|null>(null),[provider,setProvider]=useState(false);
 useEffect(()=>{let current=true;api<{enabled:boolean}>("/api/community-gifs").then(r=>{if(current)setEnabled(r.enabled);}).catch(()=>{if(current)setEnabled(true);});return()=>{current=false;};},[]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==="Escape")onClose();};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);},[onClose]);
 if(enabled===null)return <div className="gif-backdrop"><div className="gif-picker" role="dialog" aria-modal="true" aria-label="GIF picker"><p>Loading GIF library…</p><button type="button" className="ghost" onClick={onClose}>Close</button></div></div>;
 if(!enabled||provider)return <GiphyPicker onClose={onClose} onSelect={onSelect} onCommunity={enabled?()=>setProvider(false):undefined}/>;
 return <div className="gif-backdrop" onClick={onClose}><div className="gif-picker" role="dialog" aria-modal="true" aria-label="GIF picker" onClick={e=>e.stopPropagation()}><CommunityGifLibrary onClose={onClose} onSelect={onCommunitySelect} onProvider={()=>setProvider(true)}/></div></div>;
}
function GiphyPicker({ onClose, onSelect,onCommunity }: {
  onClose: () => void;
  onSelect: (gif: GiphyGif) => void;
  onCommunity?:()=>void;
}) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [gifs, setGifs] = useState<GiphyGif[]>([]);
  const [configured, setConfigured] = useState(true);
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
    setLoading(true);
    setError("");
    setGifs([]);
    gifClient().then(async (sdk) => {
      if (cancelled) return;
      setConfigured(Boolean(sdk));
      if (!sdk) return;
      const options = { rating: GIPHY_RATING, limit: 24 } as const;
      const result = term ? await sdk.search(term, options) : await sdk.trending(options);
      if (!cancelled) setGifs(result.data.filter((gif) => isGiphyId(gif.id) && isAllowedGif(gif) &&
        giphyMediaUrl(gif.images?.fixed_width_small_still?.url ?? gif.images?.fixed_width_still?.url)));
    }).catch(() => {
      if (!cancelled) setError("GIF search didn’t load. Try again shortly.");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [term]);

  return (
    <div className="gif-backdrop" onClick={onClose}>
      <div className="gif-picker" role="dialog" aria-modal="true" aria-label="GIF picker" onClick={(event) => event.stopPropagation()}>
        <div className="spread">
          <h2>GIFs</h2>
          <button className="ghost" type="button" onClick={onClose}>Close</button>
        </div>
        {onCommunity?<button type="button" className="ghost" onClick={onCommunity}>Back to Giv’er community GIFs</button>:null}
        {configured ? <form className="row" onSubmit={(event) => { event.preventDefault(); setTerm(query.trim()); }}>
          <input className="field" value={query} maxLength={50} onChange={(event) => setQuery(event.target.value)}
            placeholder="Search GIFs" aria-label="Search GIFs" autoFocus />
          <button className="ghost" type="submit">Search</button>
        </form> : <p className="privacy-note">GIF search is unavailable. You can still upload images and GIFs.</p>}
        {configured && !term ? <p className="small muted">Trending</p> : null}
        {error ? <p role="alert" className="small error">{error}</p> : null}
        {configured && loading ? <p role="status" className="small muted">Loading GIFs</p> : null}
        {configured && !loading && gifs.length === 0 && !error ? <p className="small muted">No GIFs found.</p> : null}
        <div className="gif-grid">
          {gifs.map((gif) => (
            <button key={gif.id} type="button" className="gif-tile" onClick={() => onSelect(gif)}
              aria-label={gif.title || "Attach GIF"}>
              <img src={giphyMediaUrl(gif.images.fixed_width_small_still?.url ?? gif.images.fixed_width_still?.url)}
                alt={gif.title || "GIF preview"} loading="lazy" />
            </button>
          ))}
        </div>
        <GiphyCredit />
      </div>
    </div>
  );
}
