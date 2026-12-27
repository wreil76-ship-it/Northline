"use client";
import {useEffect,useState,useRef} from "react";
import {api} from "@/lib/client";

export function useJukeboxPresence(){
  const [count,setCount]=useState<number|null>(null);
  const tab=useRef<string|null>(null);
  const sequence=useRef(0);
  useEffect(()=>{
    if(!window.crypto?.randomUUID)return;
    tab.current??=window.crypto.randomUUID();
    let mounted=true;
    const send=(action:"heartbeat"|"leave")=>{
      if(!tab.current)return;
      const sent=++sequence.current;
      void api<{activeCount:number}>("/api/jukebox/presence",{
        method:"POST",keepalive:action==="leave",body:JSON.stringify({tabId:tab.current,sequence:sent,action}),
      }).then(result=>{
        if(mounted&&action==="heartbeat"&&!document.hidden&&sent===sequence.current&&Number.isInteger(result.activeCount)&&result.activeCount>=0)setCount(result.activeCount);
      }).catch(()=>{if(mounted&&action==="heartbeat"&&sent===sequence.current)setCount(null);});
    };
    const heartbeat=()=>{if(!document.hidden)send("heartbeat");};
    const visibility=()=>{if(document.hidden){setCount(null);send("leave");}else heartbeat();};
    const leave=()=>send("leave");
    heartbeat();
    const timer=window.setInterval(heartbeat,30_000);
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pagehide",leave);
    window.addEventListener("pageshow",heartbeat);
    return()=>{mounted=false;clearInterval(timer);document.removeEventListener("visibilitychange",visibility);window.removeEventListener("pagehide",leave);window.removeEventListener("pageshow",heartbeat);leave();};
  },[]);
  return count;
}
export function JukeboxPresenceCount({count}:{count:number|null}){
  return <span className="badge" aria-live="polite" title="Approximate foreground room activity, not listening. No names or history.">
    {count===null?"Jukebox activity unavailable":`Approximately ${count} active in Jukebox`}
  </span>;
}
