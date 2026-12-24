"use client";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {api} from "@/lib/client";
import {useMe} from "@/components/AppFrame";
import {PostCard,type Post} from "@/components/PostCard";
type Track={id:string;title:string;artist:string;handle:string;note:string;startsAt:string|null;endsAt:string|null;durationMs:number;postId:string|null;status:string};
type Room={enabled:boolean;joined?:boolean;staff?:boolean;serverTime?:string;tracks?:Track[];current?:Track|null;ownTracks?:Track[];review?:Track[];post?:Post|null;replies?:Post[]};
function fmt(ms:number){const sec=Math.max(0,Math.ceil(ms/1000));return Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0")}
function ListeningRoom(){
 const [room,setRoom]=useState<Room|null>(null),[notice,setNotice]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [listening,setListening]=useState(false),[paused,setPaused]=useState(false),[muted,setMuted]=useState(false),[playPrompt,setPlayPrompt]=useState(false);
 const [title,setTitle]=useState(""),[artist,setArtist]=useState(""),[note,setNote]=useState(""),[rights,setRights]=useState(false),[file,setFile]=useState<File|null>(null),[chat,setChat]=useState("");
 const [revision,setRevision]=useState(0);
 const clock=useRef({server:0,client:0});const audio=useRef<HTMLAudioElement|null>(null);
 const active=useRef(false);const inFlight=useRef(false);
 function refresh(){setRevision(r=>r+1)}
 const current=room?.current??null;const post=room?.post??null;const currentId=current?.id??null;
 function elapsed(){return clock.current.server+performance.now()-clock.current.client}
 function sync(force=false){
  const a=audio.current;if(!a||!current?.startsAt||!current.endsAt||!listening||paused||document.hidden)return;
  const desired=Math.max(0,Math.min(current.durationMs/1000-.04,(elapsed()-Date.parse(current.startsAt))/1000));
  if(elapsed()>=Date.parse(current.endsAt)){a.pause();refresh();return}
  if(a.readyState>=1&&(force||Math.abs(a.currentTime-desired)>1.5))try{a.currentTime=desired}catch{}
 }
 useEffect(()=>{
  let pending:AbortController|undefined;
  const update=()=>{if(document.hidden||pending)return;
   const c=new AbortController();pending=c;const start=performance.now();
   void api<Room>("/api/listening",{cache:"no-store",signal:c.signal}).then(r=>{
    if(c.signal.aborted)return;
    if(r.serverTime)clock.current={server:Date.parse(r.serverTime)+(performance.now()-start)/2,client:performance.now()};
    setRoom(r);
   }).catch((e:Error)=>{if(!c.signal.aborted)setError(e.message)}).finally(()=>{if(pending===c)pending=undefined});
  };
  update();const timer=window.setInterval(update,listening?6000:30000);document.addEventListener("visibilitychange",update);
  return()=>{pending?.abort();clearInterval(timer);document.removeEventListener("visibilitychange",update)}
 },[revision,listening]);
 useEffect(()=>{active.current=listening;return()=>{active.current=false}},[listening]);
 useEffect(()=>{
  if(!listening)return;
  const stop=()=>{audio.current?.pause();setListening(false);setPaused(false);setPlayPrompt(false);void api("/api/listening",{method:"POST",body:JSON.stringify({action:"leave"})}).catch(()=>undefined)};
  const vis=()=>{if(document.hidden)stop()};
  const renew=window.setInterval(()=>{if(document.hidden)return;void api("/api/listening",{method:"POST",body:JSON.stringify({action:"listen"})}).catch((e:Error)=>{setError(e.message);stop()})},20000);
  document.addEventListener("visibilitychange",vis);return()=>{clearInterval(renew);document.removeEventListener("visibilitychange",vis);audio.current?.pause();}
 },[listening]);
 useEffect(()=>()=>{if(active.current)void api("/api/listening",{method:"POST",body:JSON.stringify({action:"leave"})}).catch(()=>undefined)},[]);
 // Room clock is the only source of playback position; the next track changes with the server's schedule.
 useEffect(()=>{if(!listening||paused||!currentId)return;const a=audio.current;if(!a)return;
  const start=()=>{sync(true);void a.play().then(()=>setPlayPrompt(false)).catch(()=>setPlayPrompt(true))};
  if(a.readyState>=1)start();a.addEventListener("loadedmetadata",start);
  return()=>a.removeEventListener("loadedmetadata",start);
 },[currentId,listening,paused]);
 useEffect(()=>{sync();},[room,listening,paused]);
 useEffect(()=>{if(!listening||!current?.endsAt||!room?.serverTime)return;
  const remaining=Date.parse(current.endsAt)-elapsed();
  const timer=window.setTimeout(()=>{audio.current?.pause();refresh()},Math.max(100,remaining+100));
  return()=>clearTimeout(timer);
 },[currentId,current?.endsAt,room?.serverTime,listening]);
 async function command(action:string,id?:string){setError("");setNotice("");if(inFlight.current)return;inFlight.current=true;setBusy(true);
  try{await api("/api/listening",{method:"POST",body:JSON.stringify({action,id})});if(action==="listen"){setListening(true);setPaused(false);}if(action==="leave"){audio.current?.pause();setListening(false);setPaused(false);setPlayPrompt(false);}if(action==="approve")setNotice("Track approved and scheduled.");if(action==="reject"||action==="withdraw")setNotice("Track removed from the listening room.");refresh();}
  catch(e){setError((e as Error).message)}finally{inFlight.current=false;setBusy(false)}
 }
 async function join(){setBusy(true);setError("");try{await api("/api/cabins/music",{method:"POST"});refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function upload(e:React.FormEvent<HTMLFormElement>){e.preventDefault();if(inFlight.current||!file||!rights)return;setError("");setNotice("");setBusy(true);inFlight.current=true;
  try{await api("/api/listening/upload",{method:"POST",body:file,headers:{"content-type":"application/octet-stream","x-giver-song-title":encodeURIComponent(title),"x-giver-song-artist":encodeURIComponent(artist),"x-giver-song-note":encodeURIComponent(note),"x-giver-music-rights":"1"}});setNotice("Your track is awaiting review.");setTitle("");setArtist("");setNote("");setFile(null);setRights(false);refresh();}
  catch(e){setError((e as Error).message)}finally{inFlight.current=false;setBusy(false)}
 }
 async function comment(e:React.FormEvent){e.preventDefault();if(!chat.trim()||!post||busy)return;setBusy(true);setError("");
  try{await api("/api/posts",{method:"POST",body:JSON.stringify({body:chat,replyToId:post.id,replyControl:"everyone"})});setChat("");refresh()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <>
 <div className="topbar spread"><h1>🎵 Listening Room</h1><Link href="/jukebox" className="ghost">The Jukebox</Link></div>
 <p className="panel">Discover independent artists and listen together to the same track as the room. Artists submit music they have permission to stream here. Moderators review each upload before it enters the queue.</p>
 {error&&<p role="alert" className="panel error">{error}</p>}{notice&&<p role="status" className="panel">{notice}</p>}
 {!room?<p role="status" className="empty">Opening the listening room…</p>:!room.enabled?<p className="panel">The listening room is not open yet.</p>:<>
 {!room.joined?<div className="panel"><button type="button" className="primary" disabled={busy} onClick={()=>void join()}>Join Music Cabin</button></div>:<>
 <div className="panel">
 <h2>Now playing</h2>
 {current?<><strong>{current.title}</strong><p>{current.artist} · <Link href={"/u/"+current.handle}>@{current.handle}</Link></p><p className="small muted">{fmt(current.durationMs)} · Room playback</p>{room.staff&&<button className="ghost" disabled={busy} onClick={()=>void command("withdraw",current.id)}>Remove track from room</button>}</>:<p>No track is playing right now.</p>}
 {listening?<div className="row" style={{flexWrap:"wrap"}}>
 <button type="button" className="ghost" disabled={!current} onClick={()=>{if(paused||playPrompt){setPaused(false);sync(true);void audio.current?.play().then(()=>setPlayPrompt(false)).catch(()=>setPlayPrompt(true));}else{audio.current?.pause();setPaused(true)}}}>{paused||playPrompt?"Play with the room":"Pause my audio"}</button>
 <button type="button" className="ghost" onClick={()=>setMuted(v=>!v)}>{muted?"Unmute":"Mute"}</button><button type="button" className="ghost" onClick={()=>void command("leave")}>Leave listening</button>
 </div>:<button type="button" className="primary" disabled={busy} onClick={()=>void command("listen")}>Listen with the room</button>}
 {listening&&current&&<audio ref={audio} src={"/api/listening/audio/"+current.id} preload="metadata" muted={muted} onError={()=>setPlayPrompt(true)} onEnded={refresh} aria-label="Room audio player"/>}
 {playPrompt&&<p className="small muted">Tap Play with the room if your browser paused playback.</p>}
 <p className="small muted">Pilot: 12 listening seats, limited monthly transfer. Audio stops when you leave this page.</p>
 </div>
 <div className="panel"><h2>Up next</h2>{room.tracks?.filter(t=>t.id!==currentId).map(t=><p key={t.id}><strong>{t.title}</strong> · {t.artist} · {fmt(t.durationMs)} {room.staff&&<button className="ghost" disabled={busy} onClick={()=>void command("withdraw",t.id)}>Remove</button>}</p>)}{!room.tracks?.some(t=>t.id!==currentId)&&<p className="muted">The queue is empty.</p>}</div>
 {post&&<section className="panel"><h2>Room conversation</h2><PostCard post={post} onChange={refresh} onReplyPosted={refresh}/>{room.replies?.map(r=><PostCard key={r.id} post={r} onChange={refresh} onReplyPosted={refresh}/>)}<form onSubmit={comment}><label className="small">Chat with listeners<textarea className="field" maxLength={500} value={chat} onChange={e=>setChat(e.target.value)} /></label><button className="primary" disabled={busy||!chat.trim()}>Send chat</button></form></section>}
 <form className="panel" onSubmit={upload}>
 <h2>Submit your own track</h2><p className="small muted">MP3 or WAV, up to 10 MB and 5 minutes. Audio is processed to strip file metadata. Your file is reviewed before anyone can listen.</p>
 <label className="small">Title<input className="field" required maxLength={100} value={title} onChange={e=>setTitle(e.target.value)}/></label>
 <label className="small">Artist<input className="field" required maxLength={100} value={artist} onChange={e=>setArtist(e.target.value)}/></label>
 <label className="small">Tell listeners about your song<textarea className="field" maxLength={400} value={note} onChange={e=>setNote(e.target.value)}/></label>
 <label className="small">Audio file<input className="field" type="file" accept=".mp3,.wav,audio/mpeg,audio/wav" onChange={e=>setFile(e.target.files?.[0]??null)} disabled={busy}/></label>
 <label className="small"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/> I control both the recording and composition rights, or have written permission to stream both on Giv’er. I allow Giv’er to process and play this upload for the listening room. I can withdraw it at any time. I have permission from all contributors and am not uploading music copied from another service.</label>
 <button type="submit" className="primary" disabled={busy||!rights||!file||file.size>10*1024*1024}>Submit for review</button>{file&&file.size>10*1024*1024&&<p role="alert">Choose a smaller file.</p>}
 </form>
 <section className="panel"><h2>Your submissions</h2>{room.ownTracks?.map(t=><p key={t.id}>{t.title} · {t.status} {["pending","approved"].includes(t.status)&&<button className="ghost" disabled={busy} onClick={()=>void command("withdraw",t.id)}>Withdraw track</button>}</p>)}</section>
 </>}
 {room.staff&&<section className="panel"><h2>Moderator track review</h2><p>Check the rights attestation and audio before approval. Reject or request clarification if rights are uncertain. A submitted attestation is not proof of rights.</p>{room.review?.map(t=><div key={t.id}><h3>{t.title} by {t.artist}</h3><p>@{t.handle} · {fmt(t.durationMs)} · {t.note}</p><audio controls preload="none" src={"/api/listening/audio/"+t.id+"?review=1"}/><div className="row"><button className="primary" disabled={busy} onClick={()=>void command("approve",t.id)}>Approve and queue</button><button className="ghost" disabled={busy} onClick={()=>void command("reject",t.id)}>Reject</button></div></div>)}</section>}
 </>}
 <Link href="/support">Report rights or safety concerns to Giv’er support</Link>
 </>;
}
export default function Page(){const{me}=useMe();return me?<ListeningRoom key={me.id}/>:null}
