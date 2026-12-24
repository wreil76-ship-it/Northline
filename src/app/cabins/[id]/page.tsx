"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, useRef } from "react";
import { useMe } from "@/components/AppFrame";
import { Composer } from "@/components/Composer";
import { PostCard, addReplyCount, updatePostList, type Post } from "@/components/PostCard";
import type { Cabin } from "@/lib/cabins";
import { api } from "@/lib/client";

function CabinScreen({id,replyPolicy}:{id:string;replyPolicy:string}) {
  const [cabin,setCabin]=useState<Cabin|null>(null);
  const [posts,setPosts]=useState<Post[]>([]);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const [draft,setDraft]=useState({dirty:false,busy:false});
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  useEffect(()=>{
    const controller=new AbortController();
    void api<{cabin:Cabin;posts:Post[]}>(`/api/cabins/${encodeURIComponent(id)}`,{signal:controller.signal,cache:"no-store"})
      .then(r=>{if(!controller.signal.aborted){setCabin(r.cabin);setPosts(r.posts)}})
      .catch((e:Error)=>{if(!controller.signal.aborted)setError(e.message)});
    return()=>controller.abort();
  },[id,revision]);
  async function membership() {
    if(!cabin||busy||draft.busy)return;
    if(cabin.joined&&draft.dirty&&!window.confirm("Leave this Cabin and discard your unsent draft?"))return;
    setBusy(true);setError("");
    try{
      const r=await api<{cabin:Cabin}>(`/api/cabins/${encodeURIComponent(id)}`,{method:cabin.joined?"DELETE":"POST"});
      if(mounted.current){setCabin(r.cabin);setDraft({dirty:false,busy:false});setRevision(n=>n+1)}
    }catch(e){if(mounted.current)setError((e as Error).message)}
    finally{if(mounted.current)setBusy(false)}
  }
  return <>
    <div className="topbar spread"><Link href="/cabins" className="ghost">← Cabins</Link><h1>{cabin?cabin.icon+" "+cabin.name:"Cabin"}</h1></div>
    {error?<p className="panel error" role="alert">{error}</p>:null}
    {!cabin&&!error?<p className="empty" role="status">Loading Cabin…</p>:null}
    {cabin?<>
      <div className="panel">
        <p>{cabin.description}</p>
        {cabin.id==="music"?<Link href="/jukebox" className="badge">🎵 The Jukebox</Link>:null}
        <p className="small muted">Cabin posts stay out of the Home feeds and trending topics. They follow your Giv’er privacy settings and can still be opened from profiles, search, direct links and deliberate quotes. Membership is private. The Charter and reporting rules apply here.</p>
        <div className="spread"><button type="button" className={cabin.joined?"ghost":"primary"} disabled={busy||draft.busy} onClick={()=>void membership()}>{cabin.joined?"Leave Cabin":"Join Cabin"}</button>
        <button type="button" className="ghost" disabled={busy||draft.busy} onClick={()=>setRevision(n=>n+1)}>Refresh</button></div>
      </div>
      {cabin.joined?<Composer cabinId={id} defaultReplyControl={replyPolicy} onPosted={()=>setRevision(n=>n+1)} onDraftStateChange={setDraft}/>:<p className="panel small muted">Join to start a post in this Cabin. You can browse before joining.</p>}
      {!posts.length?<p className="empty">This Cabin is quiet. Start a conversation!</p>:null}
      {posts.map(post=><PostCard key={post.id} post={post} onChange={next=>setPosts(current=>updatePostList(current,next))}
        onReplyPosted={reply=>setPosts(current=>current.map(item=>addReplyCount(item,reply.replyToId??"")))}/>)}
    </>:null}
  </>;
}
export default function CabinPage() {
  const {me}=useMe();
  const params=useParams<{id:string}>();
  const id=params?.id;
  return me&&id?<CabinScreen key={me.id+":"+id} id={id} replyPolicy={me.replyPolicy}/>:null;
}
