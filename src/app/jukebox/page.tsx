"use client";
import Link from "next/link";
import { useEffect,useLayoutEffect,useState,useRef,useCallback } from "react";
import { AppleMusicLoadButton,AppleMusicPinnedPlayer } from "@/components/AppleMusicInlinePlayer";
import { JukeboxDiscussion } from "@/components/JukeboxDiscussion";
import { useJukeboxPresence,JukeboxPresenceCount } from "@/components/JukeboxPresenceCount";
import { appleMusicEmbedURL } from "@/lib/apple-music-embed";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { PostCard, addReplyCount, updatePostList, type Post } from "@/components/PostCard";
import type { Cabin } from "@/lib/cabins";
type Track={title:string;artist:string;link:string;provider:string;startsAt:string;endsAt:string;post:Post};
type Inbox={cabin:Cabin;tracks:Track[];serverTime:string};
const appleKey=(t:Track)=>t.post.id+"|"+t.link;
type WorkspaceBounds={top:number;left:number;width:number;height:number;playerHeight:number};
function useListeningBounds(active:boolean,tooSmall:()=>void){
  const [bounds,setBounds]=useState<WorkspaceBounds|null>(null);
  useLayoutEffect(()=>{
    if(!active){setBounds(null);return;}
    const main=document.getElementById("main"),nav=document.querySelector(".mobile-nav"),viewport=window.visualViewport;
    const measure=()=>{
      // Background tabs may temporarily report tiny or empty bounds. Keep
      // existing foreground geometry, and revalidate when this tab returns.
      if(document.hidden)return;
      if(!main)return tooSmall();
      const top=viewport?.offsetTop??0,left=viewport?.offsetLeft??0;
      const viewportWidth=viewport?.width??window.innerWidth;
      let bottom=top+(viewport?.height??window.innerHeight);
      const navRect=nav?.getBoundingClientRect();
      if(navRect&&navRect.width>0&&navRect.height>0&&navRect.top>top&&navRect.top<bottom&&navRect.bottom>=bottom-4)bottom=navRect.top;
      const rect=main.getBoundingClientRect();
      const x=Math.max(left,rect.left),right=Math.min(left+viewportWidth,rect.right);
      const height=Math.floor(bottom-top),width=Math.floor(right-x);
      // Keep the official player and an independently scrolling reply area
      // visible, even when the phone keyboard shrinks the visual viewport.
      if(height<285||width<245){setBounds(null);tooSmall();return;}
      const next={top,left:x,width,height,playerHeight:Math.max(150,Math.min(200,height-135))};
      setBounds(old=>old&&Object.keys(next).every(k=>old[k as keyof WorkspaceBounds]===next[k as keyof WorkspaceBounds])?old:next);
    };
    measure();
    const observer=window.ResizeObserver?new ResizeObserver(measure):null;
    if(main)observer?.observe(main);if(nav)observer?.observe(nav);
    window.addEventListener("resize",measure);viewport?.addEventListener("resize",measure);viewport?.addEventListener("scroll",measure);document.addEventListener("visibilitychange",measure);
    return()=>{observer?.disconnect();window.removeEventListener("resize",measure);viewport?.removeEventListener("resize",measure);viewport?.removeEventListener("scroll",measure);document.removeEventListener("visibilitychange",measure);};
  },[active,tooSmall]);
  return bounds;
}
function Room() {
  const activeCount=useJukeboxPresence();
  const [inbox,setInbox]=useState<Inbox|null>(null),[error,setError]=useState("");
  const [busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
  const [title,setTitle]=useState(""),[artist,setArtist]=useState(""),[link,setLink]=useState(""),[comment,setComment]=useState("");
  const [notice,setNotice]=useState("");
  const [activeApple,setActiveApple]=useState<string|null>(null);
  const activeAppleRef=useRef<string|null>(null);activeAppleRef.current=activeApple;
  const [discussionId,setDiscussionId]=useState<string|null>(null);
  const scrollBeforeListening=useRef<number|null>(null);
  const workspaceScroll=useRef<HTMLDivElement>(null);
  const closeApple=useCallback((key:string)=>setActiveApple(current=>current===key?null:current),[]);
  const tooSmall=useCallback(()=>{setActiveApple(null);setNotice("The screen is too small to keep the player visible. Close the keyboard or rotate and load it again.");},[]);
  const activeTrack=inbox?.tracks.find(t=>appleKey(t)===activeApple&&!t.post.hidden&&!t.post.removed&&t.post.cabinId==="music");
  const activeFrame=activeTrack&&activeTrack.provider==="Apple Music"?appleMusicEmbedURL(activeTrack.link):null;
  const bounds=useListeningBounds(Boolean(activeTrack&&activeFrame),tooSmall);
  function selectApple(key:string){
    if(document.hidden)return;
    if(!activeApple)scrollBeforeListening.current=window.scrollY;
    setActiveApple(key);
  }
  useLayoutEffect(()=>{
    if(activeApple){workspaceScroll.current?.scrollTo(0,0);return;}
    if(scrollBeforeListening.current!==null){const y=scrollBeforeListening.current;scrollBeforeListening.current=null;requestAnimationFrame(()=>window.scrollTo(0,y));}
  },[activeApple]);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  useEffect(()=>{
    let pending:AbortController|undefined;
    const refresh=()=>{
      // The existing same-origin 30-second queue check also revalidates
      // an expressly selected player while hidden, so a removed track or
      // revoked account closes it. No extra provider/presence calls or
      // background polling when no player is selected.
      if((document.hidden&&!activeAppleRef.current)||pending)return;
      const controller=new AbortController();pending=controller;
      void api<Inbox>("/api/jukebox",{cache:"no-store",signal:controller.signal})
        .then(r=>{if(!controller.signal.aborted)setInbox(r)})
        .catch((e:Error)=>{if(!controller.signal.aborted){setError(e.message);setInbox(null);setActiveApple(null);setDiscussionId(null);}})
        .finally(()=>{if(pending===controller)pending=undefined});
    };
    refresh();
    const timer=window.setInterval(refresh,30000);
    const foreground=()=>{if(!document.hidden)refresh();};
    document.addEventListener("visibilitychange",foreground);
    return()=>{pending?.abort();clearInterval(timer);document.removeEventListener("visibilitychange",foreground)};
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
  useEffect(()=>{if(activeApple&&(!activeTrack||!activeFrame))setActiveApple(null);if(discussionId&&!inbox?.tracks.some(t=>t.post.id===discussionId&&!t.post.hidden&&!t.post.removed))setDiscussionId(null);},[inbox,activeApple,activeTrack,activeFrame,discussionId]);
  const now=inbox?Date.parse(inbox.serverTime):0;
  const future=inbox?.tracks.filter(t=>Date.parse(t.endsAt)>now)??[];
  const current=future.find(t=>Date.parse(t.startsAt)<=now);
  function update(next:Post){
    setInbox(old=>old?{...old,tracks:old.tracks.flatMap(t=>updatePostList([t.post],next).map(post=>({...t,post})))}:old)
  }
  function reply(next:Post){
    setInbox(old=>old?{...old,tracks:old.tracks.map(t=>({...t,post:addReplyCount(t.post,next.replyToId??"")}))}:old)
  }
  function discussion(t:Track){
    return <JukeboxDiscussion key={t.post.id} trackId={t.post.id} title={t.title} onChange={update} onReply={reply}
      onUnavailable={()=>{setDiscussionId(null);closeApple(appleKey(t));setNotice("This track discussion is no longer available.");}}/>;
  }
  function card(t:Track) {
    const appleFrame=t.provider==="Apple Music"&&!t.post.hidden&&!t.post.removed?appleMusicEmbedURL(t.link):null;
    const key=appleKey(t);
    return <div className="panel" key={t.post.id}>
      <h2>{t.title}</h2><p className="small muted">{t.artist} · Added by <Link href={`/u/${t.post.author.handle}`}>@{t.post.author.handle}</Link> · {new Date(t.startsAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})}</p>
      <a className="primary" href={t.link} target="_blank" rel="noopener noreferrer ugc nofollow">Listen on {t.provider} ↗</a>
      {appleFrame&&activeApple!==key?<AppleMusicLoadButton trackKey={key} select={selectApple}/>:null}
      {activeApple===key?<p className="small muted">Selected in the pinned player above.</p>:null}
      {!activeApple&&discussionId===t.post.id?discussion(t):(!activeApple||activeApple!==key)?<>{!activeApple?<button type="button" className="ghost" onClick={()=>setDiscussionId(t.post.id)}>Discuss song here</button>:null}<PostCard post={t.post} onChange={update} onReplyPosted={reply}/></>:null}
    </div>
  }
  const roomContent=<>
    <div className="topbar spread"><h1>🎵 The Jukebox</h1><Link href="/cabins/music" className="ghost">Music Cabin</Link></div>
    <p className="panel">Share a song, discover an artist, take turns and talk music. We feature each link for five minutes. Choose to load an individual Apple Music player here, or open songs on their own music service. Nothing plays automatically or in sync with the queue; Giv’er doesn’t stream or store the audio. Select a song to keep its player visible while you discuss it. Switching browser tabs keeps this player open, but Apple or your browser may stop playback. Leaving the Jukebox in this tab ends the player.</p>
    <div className="row" style={{flexWrap:"wrap"}}>{!activeApple?<JukeboxPresenceCount count={activeCount}/>:null}<span className="badge">One pending turn per member</span><span className="badge">No consecutive turns</span><span className="badge">3-hour song cooldown</span></div>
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
  if(activeTrack&&activeFrame&&bounds){
    return <div className="jukebox-listening-workspace" aria-label="Jukebox listening workspace"
      style={{top:bounds.top,left:bounds.left,width:bounds.width,height:bounds.height}}>
      <AppleMusicPinnedPlayer key={appleKey(activeTrack)} frame={activeFrame} trackKey={appleKey(activeTrack)}
        title={activeTrack.title} link={activeTrack.link} height={bounds.playerHeight} close={closeApple}/>
      <div className="jukebox-listening-scroll" ref={workspaceScroll} role="region" aria-label="Jukebox discussion and queue" tabIndex={0}>
        <div className="panel small"><JukeboxPresenceCount count={activeCount}/></div>
        {discussion(activeTrack)}
        {roomContent}
      </div>
    </div>;
  }
  return roomContent;
}
export default function JukeboxPage(){const{me}=useMe();return me?<Room key={me.id}/>:null}
