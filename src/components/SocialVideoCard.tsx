"use client";

import { useState } from "react";
import { firstSocialVideo, type SocialVideo } from "@/lib/social-video";

export function SocialVideoCard({text}:{text:string}) {
  const video=firstSocialVideo(text);
  return video?<ConsentPlayer key={video.url} video={video}/>:null;
}

function ConsentPlayer({video}:{video:SocialVideo}) {
  const [loaded,setLoaded]=useState(false);
  const [notice,setNotice]=useState(false);
  return <section className="social-video-card" aria-label={video.provider+" shared content"}>
    <div className="social-video-heading">
      <strong>{video.provider} {video.provider==="Facebook"?"video":"post"}</strong>
      <a href={video.url} target="_blank" rel="noopener noreferrer ugc nofollow">Open original ↗</a>
    </div>
    {!loaded?<div className="social-video-placeholder">
      <span className="social-video-icon" aria-hidden="true">▶</span>
      <p className="small muted">Loading connects your device to {video.provider}, which may receive your IP address and use its own cookies. Giv’er doesn’t send your account details.</p>
      <button type="button" className="primary" onClick={()=>{setNotice(false);setLoaded(true);}}>Load {video.provider} {video.provider==="Facebook"?"video":"post"}</button>
    </div>:<>
      <iframe title={video.provider+" embedded content"} src={video.frame}
        referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-presentation"
        allow="fullscreen" allowFullScreen
        className={`social-video-frame${video.vertical?" social-video-vertical":""}`}
        onError={()=>setNotice(true)}/>
      <div className="social-video-footer">
        <p className="small muted" role="status">{notice?"This player could not be loaded. Open the original link if you want.":"If the content is private, restricted or unavailable, the provider may not display it. You can open the original instead."}</p>
        <button type="button" className="ghost" onClick={()=>setLoaded(false)}>Close player</button>
      </div>
    </>}
  </section>;
}
