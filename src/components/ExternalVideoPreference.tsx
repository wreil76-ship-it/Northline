"use client";

import { useSyncExternalStore, useState } from "react";

const CHANGED="giver-external-video-preference";
const KEY=(id:string)=>"giver-external-video-v1:"+id;
function privacySignal():boolean{
  if(typeof navigator==="undefined")return false;
  return (navigator as Navigator&{globalPrivacyControl?:boolean}).globalPrivacyControl===true||
    navigator.doNotTrack==="1"||(window as Window&{doNotTrack?:string}).doNotTrack==="1";
}
function getMode(id:string):"off"|"on"|"signal"{
  if(typeof window==="undefined")return "off";
  if(privacySignal())return "signal";
  try{return localStorage.getItem(KEY(id))==="1"?"on":"off";}catch{return "off";}
}
function subscribe(notify:()=>void){
  window.addEventListener("storage",notify);window.addEventListener(CHANGED,notify);
  return ()=>{window.removeEventListener("storage",notify);window.removeEventListener(CHANGED,notify);};
}
export function useExternalVideoPreference(id:string){
  return useSyncExternalStore(subscribe,()=>getMode(id),()=>"off" as const);
}
export function setExternalVideoPreference(id:string,enabled:boolean){
  if(enabled&&privacySignal())return false;
  try{if(enabled)localStorage.setItem(KEY(id),"1");else localStorage.removeItem(KEY(id));}
  catch{return false;}
  window.dispatchEvent(new Event(CHANGED));return true;
}

export function ExternalVideoPreference({memberId}:{memberId:string}){
  const mode=useExternalVideoPreference(memberId);
  const [message,setMessage]=useState("");
  return <section className="panel stack" aria-label="External videos">
    <h2>External videos</h2>
    <label className="row">
      <input type="checkbox" checked={mode==="on"} disabled={mode==="signal"}
        onChange={e=>{setMessage(setExternalVideoPreference(memberId,e.target.checked)?"":"This browser could not save your preference.");}}/>
      Always show external videos
    </label>
    <p className="small muted">Off by default. When enabled, Facebook and Instagram players load as they scroll into view and eligible Facebook videos can start muted. Meta may receive your IP address, playback activity and its own cookies. Other devices and accounts keep their own settings.</p>
    {mode==="signal"?<p className="small muted">Your browser’s privacy signal keeps automatic external players off. You can still load individual videos.</p>:null}
    {message?<p role="status" className="small muted">{message}</p>:null}
  </section>;
}
