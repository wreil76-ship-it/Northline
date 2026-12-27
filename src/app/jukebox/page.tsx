"use client";
import Link from "next/link";
import { useEffect,useState,useRef,useCallback } from "react";
import { AppleMusicInlinePlayer } from "@/components/AppleMusicInlinePlayer";
import { appleMusicEmbedURL } from "@/lib/apple-music-embed";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { PostCard, addReplyCount, updatePostList, type Post } from "@/components/PostCard";
import type { Cabin } from "@/lib/cabins";
type Track={title:string;artist:string;link:string;provider:string;startsAt:string;endsAt:string;post:Post};
type Inbox={cabin:Cabin;tracks:Track[];serverTime:string};
const appleKey=(t:Track)=>t.post.id+"|"+t.link;
function Room() {
  const [inbox,setInbox]=useState<Inbox|null>(null),[error,setError]=useState("");
  const [busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
  const [title,setTitle]=useState(""),[artist,setArtist]=useState(""),[link,setLink]=useState(""),[comment,setComment]=useState("");
  const [notice,setNotice]=useState("");
  const [activeApple,setActiveApple]=useState<string|null>(null);
  const closeApple=useCallback((key:string)=>setActiveApple(current=>current===key?null:current),[]);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  useEffect(()=>{
    let pending:AbortController|undefined;
    const refresh=()=>{
      if(document.hidden||pending)return;
      const controller=new AbortController();pending=controller;
      void api<Inbox>("/api/jukebox",{cache:"no-store",signal:controller.signal})
        .then(r=>{if(!controller.signal.aborted)setInbox(r)})
        .catch((e:Error)=>{if(!controller.signal.aborted)setError(e.message)})
        .finally(()=>{if(pending===controller)pending=undefined});
    };
    refresh();
    const timer=window.setInterval(refresh,30000);
    document.addEventListener("visibilitychange",refresh);
    return()=>{pending?.abort();clearInterval(timer);document.removeEventListener("visibilitychange",refresh)};
  },[revision]);
  async function join() {
    if(busy)return;setBusy(true);setError("");
    try{await api("/api/cabins/music",{method:"POST"});if(mounted.current)setRevision(r=>r+1)}
    catch(e){if(mounted.current)setError((e as Error).message)}
    finally{if(mounted.current)setBusy(false)}
  }
  async function submit(event:React.FormEvent) {
    event.preventDefault();if(busy)return;setBusy(true);setError("");setNotice("");
    try{
      await api("/api/jukebox",{method:"POST",body:JSON.stringify({title,artist,link,comment})});
      if(mounted.current){setTitle("");setArtist("");setLink("");setComment("");setNotice("Song queued!");setRevision(r=>r+1)}
    }catch(e){if(mounted.current)setError((e as Error).message)}
    finally{if(mounted.current)setBusy(false)}
  }
  useEffect(()=>{if(activeApple&&!inbox?.tracks.some(t=>appleKey(t)===activeApple&&!t.post.hidden&&!t.post.removed))setActiveApple(null);},[inbox,activeApple]);
  const now=inbox?Date.parse(inbox.serverTime):0;
  const future=inbox?.tracks.filter(t=>Date.parse(t.endsAt)>now)??[];
  const current=future.find(t=>Date.parse(t.startsAt)<=now);
  function update(next:Post){
    setInbox(old=>old?{...old,tracks:old.tracks.flatMap(t=>updatePostList([t.post],next).map(post=>({...t,post})))}:old)
  }
  function reply(next:Post){
    setInbox(old=>old?{...old,tracks:old.tracks.map(t=>({...t,post:addReplyCount(t.post,next.replyToId??"")}))}:old)
  }
  function card(t:Track) {
    const appleFrame=t.provider==="Apple Music"&&!t.post.hidden&&!t.post.removed?appleMusicEmbedURL(t.link):null;
    const key=appleKey(t);
    return <div className="panel" key={t.post.id}>
      <h2>{t.title}</h2><p className="small muted">{t.artist} · Added by <Link href={`/u/${t.post.author.handle}`}>@{t.post.author.handle}</Link> · {new Date(t.startsAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}</p>
      <a className="primary" href={t.link} target="_blank" rel="noopener noreferrer ugc nofollow">Listen on {t.provider} ↗</a>
      {appleFrame?<AppleMusicInlinePlayer frame={appleFrame} trackKey={key} active={activeApple===key} select={setActiveApple} close={closeApple}/>:null}
      <PostCard post={t.post} onChange={update} onReplyPosted={reply}/>
    </div>
  }
  return <>
    <div className="topbar spread"><h1>🎵 The Jukebox</h1><Link href="/cabins/music" className="ghost">Music Cabin</Link></div>
    <p className="panel">Share a song, discover an artist, take turns and talk music. We feature each link for five minutes. Choose to load an individual Apple Music player here, or open songs on their own music service. Nothing plays automatically or in sync with the queue; Giv’er doesn’t stream or store the audio.</p>
    <div className="row" style={{flexWrap:"wrap"}}><span className="badge">One pending turn per member</span><span className="badge">No consecutive turns</span><span className="badge">3-hour song cooldown</span></div>
    {error?<p className="panel error" role="alert">{error}</p>:null}
    {notice?<p className="panel" role="status">{notice}</p>:null}
    {!inbox&&!error?<p className="empty" role="status">Loading the Jukebox…</p>:null}
    {inbox?<>
      <h2 className="panel">Featured now</h2>
      {current?card(current):<p className="empty">The Jukebox is quiet right now.</p>}
      <h2 className="panel">Up next</h2>
      {future.filter(t=>t!==current).length?future.filter(t=>t!==current).map(card):<p className="empty">No songs waiting.</p>}
      {inbox.cabin.joined?<form className="panel" onSubmit={submit}>
        <h2>Add a song</h2>
        <label className="small">Song title<input className="field" required maxLength={100} value={title} onChange={e=>setTitle(e.target.value)} disabled={busy}/></label>
        <label className="small">Artist or band<input className="field" required maxLength={100} value={artist} onChange={e=>setArtist(e.target.value)} disabled={busy}/></label>
        <label className="small">Official music link<input className="field" type="url" required maxLength={500} value={link} onChange={e=>setLink(e.target.value)} disabled={busy}/></label>
        <p className="small muted">YouTube, Spotify, SoundCloud, Bandcamp or Apple Music track links only. Use an authorized artist or label upload.</p>
        <label className="small">Why this song?<textarea className="field" maxLength={500} value={comment} onChange={e=>setComment(e.target.value)} disabled={busy}/></label>
        <button className="primary" disabled={busy} type="submit">Add to queue</button>
      </form>:<div className="panel"><button className="primary" disabled={busy} onClick={()=>void join()}>Join Music Cabin to add a song</button></div>}
      <h2 className="panel">Recently featured</h2>
      {inbox.tracks.filter(t=>Date.parse(t.endsAt)<=now).map(card)}
      <button className="ghost" onClick={()=>setRevision(r=>r+1)}>Refresh</button>
    </>:null}
  </>;
}
export default function JukeboxPage(){const{me}=useMe();return me?<Room key={me.id}/>:null}
