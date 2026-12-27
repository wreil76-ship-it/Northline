"use client";

import { useSyncExternalStore, useState } from "react";

const CHANGED="giver-external-video-preference";
// Existing Facebook/Instagram consent stays unchanged. TikTok is a new
// separately opted-in provider; never reuse Meta consent for it.
type Group="Meta"|"TikTok";
const KEY=(id:string,group:Group)=>group==="TikTok"?"giver-tiktok-video-v1:"+id:"giver-external-video-v1:"+id;
function privacySignal():boolean{
  if(typeof navigator==="undefined")return false;
  return (navigator as Navigator&{globalPrivacyControl?:boolean}).globalPrivacyControl===true||
    navigator.doNotTrack==="1"||(window as Window&{doNotTrack?:string}).doNotTrack==="1";
}
function getMode(id:string,group:Group):"off"|"on"|"signal"{
  if(typeof window==="undefined")return "off";
  if(privacySignal())return "signal";
  try{return localStorage.getItem(KEY(id,group))==="1"?"on":"off";}catch{return "off";}
}
function subscribe(notify:()=>void){
  window.addEventListener("storage",notify);window.addEventListener(CHANGED,notify);
  return ()=>{window.removeEventListener("storage",notify);window.removeEventListener(CHANGED,notify);};
}
export function useExternalVideoPreference(id:string,group:Group="Meta"){
  return useSyncExternalStore(subscribe,()=>getMode(id,group),()=>"off" as const);
}
export function setExternalVideoPreference(id:string,enabled:boolean,group:Group="Meta"){
  if(enabled&&privacySignal())return false;
  try{if(enabled)localStorage.setItem(KEY(id,group),"1");else localStorage.removeItem(KEY(id,group));}
  catch{return false;}
  window.dispatchEvent(new Event(CHANGED));return true;
}

export function ExternalVideoPreference({memberId}:{memberId:string}){
  const mode=useExternalVideoPreference(memberId);
  const tiktok=useExternalVideoPreference(memberId,"TikTok");
  const [message,setMessage]=useState("");
  return <section className="panel stack" aria-label="External videos">
    <h2>External videos</h2>
    <label className="row">
      <input type="checkbox" checked={mode==="on"} disabled={mode==="signal"}
        onChange={e=>{setMessage(setExternalVideoPreference(memberId,e.target.checked)?"":"This browser could not save your preference.");}}/>
      Always show Facebook and Instagram videos
    </label>
    <p className="small muted">Meta players are off by default. When enabled, Facebook and Instagram players load as they scroll into view and eligible Facebook videos can start muted. Meta may receive your IP address, device information and viewing activity, and may use its own cookies or tracking technologies.</p>
    <label className="row">
      <input type="checkbox" checked={tiktok==="on"} disabled={tiktok==="signal"}
        onChange={e=>{setMessage(setExternalVideoPreference(memberId,e.target.checked,"TikTok")?"":"This browser could not save your preference.");}}/>
      Always show TikTok videos
    </label>
    <p className="small muted">TikTok is a separate choice, also off by default. Enabling it loads TikTok players in view; tap the player to start playback. TikTok may receive your IP address, device information and viewing activity, and may use its own cookies or tracking technologies. Other devices and accounts keep their own settings. <a href="/charter#external-videos">Privacy details</a>.</p>
    {mode==="signal"?<p className="small muted">Your browser’s privacy signal keeps automatic external players off. You can still load individual videos.</p>:null}
    {message?<p role="status" className="small muted">{message}</p>:null}
  </section>;
}
