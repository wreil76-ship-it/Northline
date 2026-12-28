"use client";
import {useEffect,useRef,useState} from "react";

export function AppleMusicLoadButton({trackKey,select}:{trackKey:string;select:(key:string)=>void}){
  return <section className="small" aria-label="Apple Music listening">
    <p className="muted">Load Apple’s player only if you choose. Apple may receive your IP address, device details, the selected track and playback activity, and use its own cookies/account. Signed-out listeners may hear a short preview; eligible Apple Music subscribers may listen in full if Apple allows it. Giv’er does not send your account credentials. An already loaded player may stay open if you switch browser tabs; Apple and your browser decide whether playback continues. Leave the Jukebox or close the player to end it.</p>
    <button type="button" className="primary" onClick={()=>{if(!document.hidden)select(trackKey);}}>Load Apple Music player</button>
  </section>;
}

// Only the explicitly selected track gets a player, in the pinned visible
// listening workspace. The queue clock never starts, switches or seeks it.
export function AppleMusicPinnedPlayer({frame,trackKey,title,link,height,close}:{frame:string;trackKey:string;title:string;link:string;height:number;close:(key:string)=>void}){
  const player=useRef<HTMLIFrameElement>(null);
  const [attempt,setAttempt]=useState(0);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    // Switching tabs is not leaving this Jukebox. Keep the already selected
    // official iframe mounted; Apple/browser still govern playback. Actual
    // navigation, replacement, explicit close and loss of account end it.
    const leave=()=>close(trackKey);
    window.addEventListener("pagehide",leave);
    return()=>window.removeEventListener("pagehide",leave);
  },[trackKey,close]);
  useEffect(()=>{
    if(failed)return;
    const element=player.current;
    if(!element||!window.IntersectionObserver){close(trackKey);return;}
    const frameElement:HTMLIFrameElement=element;
    let visible=false,timer:number|undefined;
    // Keep the official player visibly pinned when this tab is foreground.
    // Hidden tabs can report zero intersection; that is not navigation or
    // consent withdrawal. Recheck the actual viewport on return without
    // replacing, restarting, or sending commands to the provider iframe.
    const observer=new IntersectionObserver(entries=>{
      if(document.hidden)return;
      if(entries.some(entry=>entry.isIntersecting&&entry.intersectionRatio>=0.25)){visible=true;return;}
      if(visible)close(trackKey);
    },{threshold:0.25});
    function observeForeground(){
      observer.disconnect();observer.takeRecords();window.clearTimeout(timer);visible=false;
      if(document.hidden)return;
      observer.observe(frameElement);
      timer=window.setTimeout(()=>{if(!document.hidden&&!visible)close(trackKey);},1500);
    }
    observeForeground();
    document.addEventListener("visibilitychange",observeForeground);
    return()=>{observer.disconnect();window.clearTimeout(timer);document.removeEventListener("visibilitychange",observeForeground);};
  },[trackKey,close,attempt,failed]);
  return <section className="jukebox-pinned-player" aria-label="Pinned Apple Music player">
    <div className="jukebox-player-controls">
      <strong className="jukebox-playing-title" title={title}>Apple Music · {title}</strong>
      <a href={link} target="_blank" rel="noopener noreferrer ugc nofollow" className="ghost" aria-label="Listen on Apple Music">Open ↗</a>
      <button type="button" className="ghost" aria-label="Reload Apple Music player" onClick={()=>{if(!document.hidden){setFailed(false);setAttempt(n=>n+1);}}}>Retry</button>
      <button type="button" className="ghost" aria-label="Close Apple Music player" onClick={()=>close(trackKey)}>Close</button>
    </div>
    {failed?<p role="status" className="small muted">Apple’s player could not load. Use Open Apple Music instead.</p>:
      <iframe ref={player} key={attempt} src={frame} title="Apple Music embedded player" height={height} width="100%"
        referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms"
        allow="encrypted-media; autoplay 'none'" onError={()=>setFailed(true)}
        style={{display:"block",border:0,borderRadius:10,background:"transparent",height}}/>}
  </section>;
}
