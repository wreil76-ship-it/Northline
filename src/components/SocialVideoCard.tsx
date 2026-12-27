"use client";

import { useEffect, useRef, useState } from "react";
import { firstSocialVideo, type SocialVideo } from "@/lib/social-video";
import { setExternalVideoPreference, useExternalVideoPreference } from "./ExternalVideoPreference";

export function SocialVideoCard({text,memberId}:{text:string;memberId:string}) {
  const video=firstSocialVideo(text);
  return video?<ConsentPlayer key={memberId+":"+video.url} video={video} memberId={memberId}/>:null;
}

function ConsentPlayer({video,memberId}:{video:SocialVideo;memberId:string}) {
  const mode=useExternalVideoPreference(memberId);
  const [manual,setManual]=useState(false);
  const [closed,setClosed]=useState(false);
  const [visible,setVisible]=useState(false);
  const [notice,setNotice]=useState(false);
  const [message,setMessage]=useState("");
  const card=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(mode!=="on"||!card.current||!window.IntersectionObserver){setVisible(false);return;}
    // Unmount auto-loaded players outside the viewport: no offscreen downloads or audio.
    const observer=new IntersectionObserver(entries=>setVisible(entries.some(e=>e.isIntersecting)),{rootMargin:"0px",threshold:0.1});
    observer.observe(card.current);
    return ()=>{observer.disconnect();setVisible(false);};
  },[mode]);
  const auto=mode==="on"&&visible&&!closed&&!manual;
  const loaded=manual||auto;
  const player=auto&&video.provider==="Facebook"?video.frame.replace("autoplay=false","autoplay=true"):video.frame;
  return <section ref={card} className="social-video-card" aria-label={video.provider+" shared content"}>
    <div className="social-video-heading">
      <strong>{video.provider} {video.provider==="Facebook"?"video":"post"}</strong>
      <a href={video.url} target="_blank" rel="noopener noreferrer ugc nofollow">Open original ↗</a>
    </div>
    {!loaded?<div className="social-video-placeholder">
      <span className="social-video-icon" aria-hidden="true">▶</span>
      <p className="small muted">Loading connects your device to {video.provider}, which may receive your IP address and use its own cookies. Giv’er doesn’t send your account details.</p>
      <button type="button" className="primary" onClick={()=>{setNotice(false);setManual(true);setClosed(false);}}>Load {video.provider} {video.provider==="Facebook"?"video":"post"}</button>
      {mode==="off"?<button type="button" className="ghost" onClick={()=>{setClosed(false);setMessage(setExternalVideoPreference(memberId,true)?"":"This browser could not save your preference.");}}>Always show external videos</button>:null}
      {mode==="signal"?<p className="small muted">Your browser’s privacy signal keeps automatic players off.</p>:null}
      {message?<p role="status" className="small muted">{message}</p>:null}
    </div>:<>
      <iframe title={video.provider+" embedded content"} src={player}
        referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-presentation"
        allow={auto&&video.provider==="Facebook"?"fullscreen; autoplay":"fullscreen"} allowFullScreen
        className={`social-video-frame${video.vertical?" social-video-vertical":""}`}
        onError={()=>setNotice(true)}/>
      <div className="social-video-footer">
        <p className="small muted" role="status">{notice?"This player could not be loaded. Open the original link if you want.":"If the content is private, restricted or unavailable, the provider may not display it. You can open the original instead."}</p>
        <button type="button" className="ghost" onClick={()=>{setManual(false);setClosed(true);}}>Close player</button>
      </div>
    </>}
  </section>;
}
