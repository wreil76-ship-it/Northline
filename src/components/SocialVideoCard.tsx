"use client";

import { useEffect, useRef, useState } from "react";
import { firstSocialVideo, parseSocialVideo, type SocialVideo } from "@/lib/social-video";
import { api } from "@/lib/client";
import { setExternalVideoPreference, useExternalVideoPreference } from "./ExternalVideoPreference";

export function SocialVideoCard({text,memberId}:{text:string;memberId:string}) {
  const video=firstSocialVideo(text);
  return video?<ConsentPlayer key={memberId+":"+video.url} video={video} memberId={memberId}/>:null;
}

function ConsentPlayer({video,memberId}:{video:SocialVideo;memberId:string}) {
  const group=video.provider==="TikTok"?"TikTok":"Meta";
  const mode=useExternalVideoPreference(memberId,group);
  const label=video.provider==="Instagram"?"post":"video";
  const alwaysLabel=group==="TikTok"?"Always show TikTok videos":"Always show Facebook and Instagram videos";
  const [manual,setManual]=useState(false);
  const [closed,setClosed]=useState(false);
  const [visible,setVisible]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [message,setMessage]=useState("");
  const [resolved,setResolved]=useState<SocialVideo|null|undefined>(undefined);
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
  useEffect(()=>{
    if(!loaded||!video.short||resolved!==undefined)return;
    const controller=new AbortController();
    const endpoint=video.provider==="TikTok"?"/api/tiktok/resolve-share":"/api/facebook/resolve-share";
    api<{url:string|null}>(endpoint,{method:"POST",body:JSON.stringify({url:video.url}),signal:controller.signal})
      .then(result=>{if(controller.signal.aborted)return;const parsed=result.url?parseSocialVideo(result.url):null;setResolved(parsed?.provider===video.provider&&!parsed.short?parsed:null);})
      .catch(()=>{if(!controller.signal.aborted)setResolved(null);});
    return ()=>controller.abort();
  },[loaded,video.short,video.url,video.provider,resolved]);
  const chosen=video.short?resolved:video;
  const player=chosen?(auto&&chosen.provider==="Facebook"&&!chosen.post?chosen.frame.replace("autoplay=false","autoplay=true"):chosen.frame):"";
  const reload=()=>{if(resolved===null)setResolved(undefined);setManual(true);setClosed(false);setAttempt(x=>x+1);};
  const close=()=>{setManual(false);setClosed(true);};

  return <section ref={card} className="social-video-card" aria-label={video.provider+" shared content"}>
    <div className="social-video-heading">
      <strong>{video.provider} {label}</strong>
      <a href={video.url} target="_blank" rel="noopener noreferrer ugc nofollow">Open original ↗</a>
    </div>
    {!loaded?<div className="social-video-placeholder">
      <span className="social-video-icon" aria-hidden="true">▶</span>
      <p className="small muted">Loading connects your device to {video.provider}, which may receive your IP address, link, device information and viewing activity, and use its own cookies and tracking technologies. {video.short?`For this shortened link, Giv’er first checks the public link with ${video.provider}. `:""}Giv’er doesn’t send your account details. <a href="/charter#external-videos">Privacy details</a>.</p>
      <button type="button" className="primary" onClick={reload}>Load {video.provider} {label}</button>
      {mode==="off"?<button type="button" className="ghost" onClick={()=>{setClosed(false);setMessage(setExternalVideoPreference(memberId,true,group)?"":"This browser could not save your preference.");}}>{alwaysLabel}</button>:null}
      {mode==="signal"?<p className="small muted">Your browser’s privacy signal keeps automatic players off.</p>:null}
      {message?<p role="status" className="small muted">{message}</p>:null}
    </div>:<>
      {!player?<div className="social-video-footer">
        <p className="small muted" role="status">{resolved===null?`${video.provider} did not provide a public embed for this link. Use Open original.`:`Checking the public link with ${video.provider}…`}</p>
        {resolved===null?<button type="button" className="ghost" onClick={reload}>Retry player</button>:null}
        <button type="button" className="ghost" onClick={close}>Close player</button>
      </div>:<PlayerFrame key={player+":"+attempt} player={player} chosen={chosen!} auto={auto} retry={reload} close={close}/>}

    </>}
  </section>;
}

/* A cross-origin iframe's load event only means navigation ended. A blank or
   restricted player may still fire load, so keep retry and original link visible
   without claiming playback succeeded or inspecting the provider's page. */
function PlayerFrame({player,chosen,auto,retry,close}:{player:string;chosen:SocialVideo;auto:boolean;retry:()=>void;close:()=>void}) {
  const [stage,setStage]=useState<"pending"|"navigated"|"failed">("pending");
  const frame=useRef<HTMLIFrameElement>(null);
  useEffect(()=>{
    if(chosen.provider!=="TikTok")return;
    // Only listen for the official player error signal from this exact frame.
    // No playback events are collected, stored or sent to Giv’er.
    const listener=(event:MessageEvent)=>{
      if(event.origin!=="https://www.tiktok.com"||event.source!==frame.current?.contentWindow)return;
      const payload=event.data;
      if(payload?.["x-tiktok-player"]===true&&payload.type==="onPlayerError")setStage("failed");
    };
    window.addEventListener("message",listener);return ()=>window.removeEventListener("message",listener);
  },[chosen.provider]);
  useEffect(()=>{
    if(stage!=="pending")return;
    const timer=setTimeout(()=>setStage("failed"),12000);
    return ()=>clearTimeout(timer);
  },[stage]);
  return <>
    <div className="social-video-footer social-video-controls">
      <p className="small muted" role="status">{stage==="pending"?`Connecting to ${chosen.provider}…`:stage==="failed"?"This player could not be loaded. Retry or use Open original.":"Player blank or not playing? Retry or use Open original."}</p>
      <button type="button" className="ghost" onClick={retry}>Retry player</button>
      <button type="button" className="ghost" onClick={close}>Close player</button>
    </div>
    {stage!=="failed"?<iframe ref={frame} title={chosen.provider+" embedded content"} src={player}
      referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-presentation"
      allow={auto&&chosen.provider==="Facebook"?"fullscreen; autoplay":"fullscreen"} allowFullScreen
      className={`social-video-frame${chosen.post?" social-video-story":chosen.vertical?" social-video-vertical":""}`}
      onLoad={()=>setStage(old=>old==="pending"?"navigated":old)} onError={()=>setStage("failed")}/>:null}
  </>;
}
