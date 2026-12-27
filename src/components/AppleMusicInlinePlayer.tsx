"use client";
import {useEffect,useRef,useState} from "react";

// One explicit, individual player. Never starts itself or connects merely
// because a featured turn begins. The parent grants at most one active slot.
export function AppleMusicInlinePlayer({frame,trackKey,active,select,close}:{frame:string;trackKey:string;active:boolean;select:(key:string)=>void;close:(key:string)=>void}){
  const player=useRef<HTMLIFrameElement>(null);
  const [attempt,setAttempt]=useState(0);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    if(!active||failed)return;
    const element=player.current;
    if(!element||!window.IntersectionObserver){close(trackKey);return;}
    let visible=false;
    // A user just selected the player; keep its controls visible. When they
    // scroll it out of view, close it rather than continue hidden playback.
    element.scrollIntoView({block:"nearest"});
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting&&entry.intersectionRatio>=0.25)){visible=true;return;}
      if(visible)close(trackKey);
    },{threshold:0.25});
    observer.observe(element);
    const timer=window.setTimeout(()=>{if(!visible)close(trackKey);},1500);
    const hide=()=>{if(document.hidden)close(trackKey);};
    const leave=()=>close(trackKey);
    document.addEventListener("visibilitychange",hide);
    window.addEventListener("pagehide",leave);
    hide();
    return()=>{observer.disconnect();clearTimeout(timer);document.removeEventListener("visibilitychange",hide);window.removeEventListener("pagehide",leave);};
  },[active,trackKey,close,attempt,failed]);
  useEffect(()=>()=>close(trackKey),[trackKey,close]);
  useEffect(()=>{if(!active)setFailed(false);},[active]);
  return <section className="small" aria-label="Apple Music listening">
    {!active?<><p className="muted">Load Apple’s player only if you choose. Apple may receive your IP address, device details, the selected track and playback activity, and use its own cookies/account. Signed-out listeners may hear a short preview; eligible Apple Music subscribers may listen in full if Apple allows it. Giv’er does not send your account credentials.</p>
      <button type="button" className="primary" onClick={()=>{if(!document.hidden){setFailed(false);select(trackKey);}}}>Load Apple Music player</button></>:
      <div>
        <div className="row" style={{flexWrap:"wrap",marginBottom:6}}>
          <button type="button" className="ghost" onClick={()=>{setFailed(false);setAttempt(n=>n+1);}}>Reload Apple Music player</button>
          <button type="button" className="ghost" onClick={()=>close(trackKey)}>Close Apple Music player</button>
        </div>
        {failed?<p role="status" className="muted">Apple’s player could not load. Use Listen on Apple Music instead.</p>:
          <iframe ref={player} key={attempt} src={frame} title="Apple Music embedded player" height={200} width="100%"
            referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms"
            allow="encrypted-media; autoplay 'none'" onError={()=>setFailed(true)}
            style={{display:"block",border:0,borderRadius:12,maxWidth:660,background:"transparent"}}/>
        }
        <p className="muted">If playback or Apple sign-in is unavailable here, open Apple Music directly. This is individual playback, not a shared stream.</p>
      </div>}
  </section>;
}
