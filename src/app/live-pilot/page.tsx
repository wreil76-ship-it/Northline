"use client";
import {useEffect,useRef,useState,useCallback} from "react";
import Link from "next/link";
import type {Room as MediaRoom} from "livekit-client";
import {api} from "@/lib/client";
import {useMe} from "@/components/AppFrame";

type Status={available:boolean;mode?:"mock"|"livekit-build";healthy?:boolean;eligible?:boolean;accepted?:boolean;hostAllowed?:boolean;owner?:boolean;staff?:boolean;emergency?:boolean;
 room?:{id:string;handle:string|null;isHost:boolean;hasSeat:boolean;expiresAt:string}|null;staffRoom?:{id:string;handle:string|null;state:string;reports:number;categories:Array<{category:string;n:number}>}|null};
type Active={roomId:string;mode:"mock"|"livekit-build";host:boolean;deadline:number};
const explain="Pilot only, for approved adults 18+. LiveKit is a third-party media service and processes connection information, audio and video. Project analytics region is US; media processing can occur outside Canada. Giv’er does not record the pilot; do not share personal information. Streams are not guaranteed end-to-end encrypted. Participants may record independently. Report abuse and leave any time.";
export default function LivePilot(){
 const {me}=useMe();
 const [state,setState]=useState<Status|null>(null),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),
 [handle,setHandle]=useState(""),[adult,setAdult]=useState(false),[hostAllowed,setHostAllowed]=useState(false),
 [consent,setConsent]=useState(false),[category,setCategory]=useState("harassment"),[connected,setConnected]=useState(false);
 const media=useRef<MediaRoom|null>(null),active=useRef<Active|null>(null),elements=useRef<HTMLDivElement|null>(null),
 generation=useRef(0),joining=useRef(false);
 const act=useCallback((body:Record<string,unknown>)=>api("/api/live-pilot",{method:"POST",body:JSON.stringify(body)}),[]);
 const disconnect=useCallback((tellServer=true)=>{
   generation.current+=1;joining.current=false;
   const a=active.current;active.current=null;
   const room=media.current;media.current=null;
   if(room)void room.disconnect().catch(()=>undefined);
   elements.current?.replaceChildren();setConnected(false);
   if(a&&tellServer)void act({action:"leave",roomId:a.roomId}).catch(()=>undefined);
 },[act]);
 const refresh=useCallback(async()=>{
  try{const next=await api<Status>("/api/live-pilot",{cache:"no-store",signal:AbortSignal.timeout(5000)});
   setState(next);const a=active.current;
   if(a&&(!next.healthy||!next.room||a.roomId!==next.room.id||!next.room.hasSeat)){disconnect();setNotice("Live pilot ended or your seat is unavailable.");}
  }catch{setState({available:false});disconnect();setNotice("Live pilot unavailable.");}
 },[disconnect]);
 useEffect(()=>{
  if(!me)return;void refresh();
  const timer=window.setInterval(()=>void refresh(),3000);
  const safety=window.setInterval(()=>{
   const a=active.current;if(!a)return;
   if(Date.now()>=a.deadline){disconnect();setNotice("Seat expired.");return;}
  },500);
  const renew=window.setInterval(()=>{
   const a=active.current;if(!a)return;
   void act({action:"heartbeat",roomId:a.roomId}).then(r=>{
    if(active.current===a){const value=r as {expiresAt:string};a.deadline=Math.min(new Date(value.expiresAt).getTime(),Date.now()+12000);}
   }).catch(()=>{if(active.current===a){disconnect();setNotice("Safety connection unavailable.");}});
  },5000);
  const hidden=()=>{if(document.hidden)disconnect();};
  document.addEventListener("visibilitychange",hidden);
  return()=>{clearInterval(timer);clearInterval(safety);clearInterval(renew);document.removeEventListener("visibilitychange",hidden);disconnect();};
 },[me?.id,refresh,disconnect,act]);
 async function change(body:Record<string,unknown>,msg:string){setBusy(true);setNotice("");try{await act(body);setNotice(msg);}catch(e){setNotice(e instanceof Error?e.message:"Action unavailable.");}finally{await refresh();setBusy(false);}}
 async function connect(){
  if(!state?.room||!state.mode||joining.current||connected)return;
  setBusy(true);setNotice("");joining.current=true;const g=++generation.current,id=state.room.id,host=state.room.isHost,mode=state.mode;
  try{
   const r=await act({action:"join",roomId:id}) as {media:{url:string;token:string};expiresAt:string};
   if(g!==generation.current){void act({action:"leave",roomId:id}).catch(()=>undefined);return;}
   active.current={roomId:id,host,mode,deadline:Math.min(new Date(r.expiresAt).getTime(),Date.now()+12000)};
   if(mode==="mock"){setConnected(true);return;}
   // Media SDK loaded only after an authorized, explicit Connect action. No
   // camera/microphone access until the approved host selects that action.
   const {Room,RoomEvent,Track}=await import("livekit-client");
   if(g!==generation.current)return;
   const room=new Room({adaptiveStream:true,dynacast:true});media.current=room;
   room.on(RoomEvent.TrackSubscribed,track=>{
    if(g!==generation.current||host)return;
    const element=track.attach();element.autoplay=true;
    if(element instanceof HTMLVideoElement){element.playsInline=true;element.controls=true;element.style.width="100%";}
    elements.current?.appendChild(element);
   });
   room.on(RoomEvent.TrackUnsubscribed,track=>track.detach().forEach(el=>el.remove()));
   room.on(RoomEvent.Disconnected,()=>{if(g===generation.current){disconnect();setNotice("Media connection closed.");}});
   await room.connect(r.media.url,r.media.token);
   if(g!==generation.current){await room.disconnect();return;}
   if(host){
     await room.localParticipant.setCameraEnabled(true,{resolution:{width:640,height:360,frameRate:20}});
     if(g!==generation.current){await room.disconnect();return;}
     await room.localParticipant.setMicrophoneEnabled(true);
     const track=room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
     if(track){const el=track.attach();el.muted=true;el.autoplay=true;if(el instanceof HTMLVideoElement){el.playsInline=true;el.style.width="100%";}elements.current?.appendChild(el);}
   }
   if(g===generation.current)setConnected(true);
  }catch{disconnect();setNotice("Could not connect. Review device permission and try a new pilot.");}
  finally{joining.current=false;setBusy(false);}
 }
 if(!me)return null;
 return <>
  <div className="topbar"><h1>Giv’er Live pilot</h1></div>
  {!state?<section className="panel">Checking availability…</section>:!state.available?<section className="panel stack"><h2>Not available yet</h2><p>Live broadcasting has not launched.</p><Link href="/" className="ghost">Home</Link></section>:<>
   <section className="panel stack"><h2>{state.mode==="mock"?"No media rehearsal":"Private invited pilot"}</h2><p>{state.mode==="mock"?"Local simulation only; no media, provider request or cost.":explain}</p>
   <p className="small muted">{state.healthy?"Safety watchdog connected.":"Safety watchdog unavailable. No new media sessions."}</p>{notice?<p role="status">{notice}</p>:null}</section>
   {state.owner?<section className="panel stack"><h2>Owner controls</h2><label htmlFor="pilot-handle">Invited adult's exact handle</label>
   <input id="pilot-handle" className="field" maxLength={20} value={handle} onChange={e=>setHandle(e.target.value)}/>
   <label><input type="checkbox" checked={adult} onChange={e=>setAdult(e.target.checked)}/> I verified that this invited member is at least 18.</label>
   <label><input type="checkbox" checked={hostAllowed} onChange={e=>setHostAllowed(e.target.checked)}/> Allow broadcasting (otherwise viewer only)</label>
   <button className="primary" disabled={busy||!adult||!handle.trim()} onClick={()=>change({action:"grant",handle:handle.trim().toLowerCase(),adultVerified:adult,hostAllowed},"Approval saved.")}>Approve adult</button>
   <button className="ghost" disabled={busy||!handle.trim()} onClick={()=>change({action:"revoke",handle:handle.trim().toLowerCase()},"Approval revoked.")}>Revoke access</button>
   {state.emergency?<button className="ghost" disabled={busy||Boolean(state.staffRoom)} onClick={()=>change({action:"clearEmergency"},"Emergency lock cleared.")}>Clear emergency lock</button>:null}
   </section>:null}
   {state.staff?<section className="panel stack"><h2>Moderator safety</h2><button className="ghost" disabled={busy} onClick={()=>{if(confirm("Stop all pilot media and lock admission?"))void change({action:"emergency"},"Emergency stop requested; waiting for verified closure.");}}>Emergency stop and lock</button>
   {state.staffRoom?<><p>Room: {state.staffRoom.state} · {state.staffRoom.handle?"@"+state.staffRoom.handle:"Unavailable host"} · {state.staffRoom.reports} private reports</p>{state.staffRoom.categories.length?<ul>{state.staffRoom.categories.map(c=><li key={c.category}>{c.category}: {c.n}</li>)}</ul>:null}<button className="ghost" disabled={busy} onClick={()=>change({action:"stop",roomId:state.staffRoom!.id},"Stop requested; watchdog verifies closure.")}>Stop room</button></>:null}</section>:null}
   {!state.eligible?<section className="panel">Only invited adults approved by the owner may take part.</section>:!state.accepted?<section className="panel stack">
   <p>{explain}</p><label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I am at least 18 and accept this pilot disclosure.</label>
   <button className="primary" disabled={!consent||busy} onClick={()=>change({action:"accept",adult:true,consent},"Pilot consent saved.")}>Accept pilot terms</button></section>:<>
   <section className="panel stack"><button className="ghost" disabled={busy} onClick={()=>{if(confirm("Withdraw pilot consent and access? Your regular Giv’er account is unchanged.")){disconnect();void change({action:"withdraw"},"Pilot consent and access withdrawn.");}}}>Withdraw pilot consent</button></section>
   {state.hostAllowed&&!state.room?<section className="panel stack"><h2>Broadcast</h2><p>Up to ten minutes, five viewers, no recording.</p><button className="primary" disabled={busy||!state.healthy} onClick={()=>change({action:"start",minutes:10},"Room requested. Wait for the watchdog to open it.")}>Request broadcast room</button></section>:null}
   <section className="panel stack"><h2>Live room</h2>
   {state.room?<><p>{state.room.handle?"Broadcast by @"+state.room.handle:"Broadcast"} · Ends by {new Date(state.room.expiresAt).toLocaleTimeString()}</p>
   {!connected?<button className="primary" disabled={busy||!state.healthy} onClick={connect}>{state.room.isHost?(state.mode==="mock"?"Connect simulated broadcaster":"Start camera and microphone"):"Join as viewer"}</button>:
    <><button className="ghost" onClick={()=>disconnect()}>{state.room.isHost?"End broadcast":"Leave"}</button>
    {state.mode==="mock"?<p role="status">Simulated media seat connected; no actual camera or microphone.</p>:null}
    {!state.room.isHost&&state.mode!=="mock"?<button className="ghost" onClick={()=>void media.current?.startAudio().catch(()=>setNotice("Audio unavailable."))}>Enable audio</button>:null}</>}
   <div ref={elements} aria-label="Live media area"/>
   {!state.room.isHost?<><label htmlFor="pilot-report">Report category</label><select id="pilot-report" className="field" value={category} onChange={e=>setCategory(e.target.value)}>
   {["doxxing","harassment","threats","impersonation","spam","other"].map(x=><option key={x}>{x}</option>)}</select>
   <button className="ghost" disabled={busy} onClick={()=>change({action:"report",roomId:state.room!.id,category},"Private report submitted.")}>Report broadcast</button>{state.room.handle?<Link className="ghost" href={`/u/${state.room.handle}`}>Open profile to block or mute</Link>:null}</>:null}
   </>:<p>No available broadcast.</p>}</section></>}
   </>}
  </>;
}
