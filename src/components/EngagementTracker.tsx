"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { engagementFeature, type EngagementKind } from "@/lib/engagement-types";

const PREFERENCE = "giver-aggregate-usage";
const CHANGE = "giver-aggregate-usage-changed";
type Choice = "allow" | "decline" | "unset" | "unavailable";

function privacySignal() {
  return navigator.doNotTrack === "1" || (navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl === true;
}
function getChoice(memberId:string): Choice {
  if (privacySignal()) return "unavailable";
  try {
    const raw = localStorage.getItem(PREFERENCE+":"+memberId);
    return raw === "allow" || raw === "decline" ? raw : "unset";
  } catch {
    // No functioning storage/choice means no telemetry.
    return "unavailable";
  }
}
function choose(memberId:string,value: "allow" | "decline") {
  try { localStorage.setItem(PREFERENCE+":"+memberId,value); } catch { /* remain disabled */ }
  window.dispatchEvent(new Event(CHANGE));
}
function useChoice(memberId:string) {
  const [choice,setChoice]=useState<Choice>("unavailable");
  useEffect(()=>{
    const read=()=>setChoice(getChoice(memberId));
    read();
    window.addEventListener(CHANGE,read);
    window.addEventListener("storage",read);
    return ()=>{window.removeEventListener(CHANGE,read);window.removeEventListener("storage",read);};
  },[memberId]);
  return choice;
}

export function EngagementTracker({pathname,memberId}:{pathname:string;memberId:string}) {
  const choice=useChoice(memberId);
  const feature=engagementFeature(pathname);
  const lastVisit=useRef({key:"",at:0});
  useEffect(()=>{
    if (choice!=="allow" || !feature) return;
    let pending:AbortController|null=null;
    let lastInteraction=performance.now();
    let visibleSince=performance.now();
    function send(kind:EngagementKind) {
      if (!feature || document.hidden || getChoice(memberId)!=="allow" || pending) return;
      const controller=new AbortController();
      pending=controller;
      const visitKey=memberId+":"+new Date().toISOString().slice(0,10);
      if (kind==="visit" && lastVisit.current.key===visitKey && Date.now()-lastVisit.current.at<30*60_000) {pending=null;return;}
      void api("/api/engagement",{method:"POST",body:JSON.stringify({kind,feature,consented:true}),signal:controller.signal})
        .then(()=>{if(kind==="visit" && !controller.signal.aborted)lastVisit.current={key:visitKey,at:Date.now()};})
        .catch(()=>undefined)
        .finally(()=>{if(pending===controller)pending=null;});
    }
    const interaction=()=>{lastInteraction=performance.now();};
    const visibility=()=>{
      visibleSince=performance.now();
      lastInteraction=visibleSince;
      if(!document.hidden)send("visit");
      else {pending?.abort();pending=null;}
    };
    const countMinute=()=>{
      const now=performance.now();
      if (!document.hidden && now-visibleSince>=55_000 && now-lastInteraction<=120_000) {
        send("minute");
      }
    };
    const events=["pointerdown","keydown","touchstart","scroll"] as const;
    for(const event of events)window.addEventListener(event,interaction,{passive:true,capture:true});
    document.addEventListener("visibilitychange",visibility);
    send("visit");
    const timer=window.setInterval(countMinute,60_000);
    return ()=>{
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",visibility);
      for(const event of events)window.removeEventListener(event,interaction,true);
    };
  },[choice,feature,memberId]);

  // Non-blocking, browser-local consent. Never turn on measurements silently.
  if(pathname!=="/" || choice!=="unset")return null;
  return <div className="panel stack" role="region" aria-label="Optional community usage totals">
    <strong>Help improve Giv’er?</strong>
    <p className="small muted">Share optional grouped usage totals from this browser. No browsing histories, search terms, private messages, or advertising trackers. Change your choice in Privacy anytime.</p>
    <div className="row">
      <button type="button" className="primary" onClick={()=>choose(memberId,"allow")}>Allow usage totals</button>
      <button type="button" className="ghost" onClick={()=>choose(memberId,"decline")}>No thanks</button>
    </div>
  </div>;
}

export function EngagementPreference({memberId}:{memberId:string}) {
  const choice=useChoice(memberId);
  return <div className="panel stack">
    <h2>Optional community usage totals</h2>
    <p className="small muted">Counts visits and estimates active time on selected community sections for grouped owner statistics. It never includes your messages, profiles, private settings, alerts, safety actions, or search terms. Your choice applies to this account in this browser.</p>
    {choice==="unavailable" ? <p className="small muted">Usage totals are disabled because browser privacy preferences or storage prevent collection.</p>
      : <div className="row">
        <button type="button" className={choice==="allow"?"primary":"ghost"} aria-pressed={choice==="allow"} onClick={()=>choose(memberId,"allow")}>Allow usage totals</button>
        <button type="button" className={choice==="decline"?"primary":"ghost"} aria-pressed={choice==="decline"} onClick={()=>choose(memberId,"decline")}>Do not include me</button>
      </div>}
    <a className="small" href="/charter">Privacy &amp; Safety Charter</a>
  </div>;
}
