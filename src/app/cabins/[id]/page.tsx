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
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [loadingMore,setLoadingMore]=useState(false),[moreError,setMoreError]=useState("");
  const moreRequest=useRef<AbortController|null>(null),generation=useRef(0);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [revision,setRevision]=useState(0);
  const [draft,setDraft]=useState({dirty:false,busy:false});
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  useEffect(()=>{
    const controller=new AbortController(),g=++generation.current;
    moreRequest.current?.abort();moreRequest.current=null;
    setNextCursor(null);setMoreError("");setLoadingMore(false);setError("");
    void api<{cabin:Cabin;posts:Post[];nextCursor?:string|null}>(`/api/cabins/${encodeURIComponent(id)}`,{signal:controller.signal,cache:"no-store"})
      .then(r=>{if(!controller.signal.aborted&&g===generation.current){setCabin(r.cabin);setPosts(r.posts);setNextCursor(r.nextCursor??null)}})
      .catch((e:Error)=>{if(!controller.signal.aborted&&g===generation.current)setError(e.message)});
    return()=>{controller.abort();moreRequest.current?.abort();moreRequest.current=null;};
  },[id,revision]);
  async function loadMore(){
    if(!nextCursor||moreRequest.current)return;
    const controller=new AbortController(),g=generation.current;
    moreRequest.current=controller;setLoadingMore(true);setMoreError("");
    try{
      const result=await api<{cabin:Cabin;posts:Post[];nextCursor?:string|null}>(`/api/cabins/${encodeURIComponent(id)}?cursor=${encodeURIComponent(nextCursor)}`,{signal:controller.signal,cache:"no-store"});
      if(controller.signal.aborted||g!==generation.current)return;
      setPosts(current=>{const seen=new Set(current.map(post=>post.id));return [...current,...result.posts.filter(post=>{if(seen.has(post.id))return false;seen.add(post.id);return true;})];});
      setCabin(result.cabin);setNextCursor(result.nextCursor??null);
    }catch(e){
      if(!controller.signal.aborted&&g===generation.current)setMoreError((e as Error).message);
    }finally{
      if(moreRequest.current===controller){moreRequest.current=null;setLoadingMore(false);}
    }
  }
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
        {cabin.id==="local-news"?<Link href="/local-alerts" className="ghost">Local Alerts</Link>:null}
        <p className="small muted">Cabin posts stay out of the Home feeds and trending topics. They follow your Giv’er privacy settings and can still be opened from profiles, search, direct links and deliberate quotes. Membership is private. The Charter and reporting rules apply here.</p>
        <div className="spread"><button type="button" className={cabin.joined?"ghost":"primary"} disabled={busy||draft.busy} onClick={()=>void membership()}>{cabin.joined?"Leave Cabin":"Join Cabin"}</button>
        <button type="button" className="ghost" disabled={busy||draft.busy} onClick={()=>setRevision(n=>n+1)}>Refresh</button></div>
      </div>
      {cabin.joined?<Composer cabinId={id} defaultReplyControl={replyPolicy} onPosted={()=>setRevision(n=>n+1)} onDraftStateChange={setDraft}/>:<p className="panel small muted">Join to start a post in this Cabin. You can browse before joining.</p>}
      {!posts.length?<p className="empty">This Cabin is quiet. Start a conversation!</p>:null}
      {posts.map(post=><PostCard key={post.id} post={post} onChange={next=>setPosts(current=>updatePostList(current,next))}
        onReplyPosted={reply=>setPosts(current=>current.map(item=>addReplyCount(item,reply.replyToId??"")))}/>)}
      {nextCursor?<div className="panel stack">
        {moreError?<p className="error" role="alert">{moreError}</p>:null}
        <button className="ghost" type="button" disabled={loadingMore||busy} onClick={()=>void loadMore()}>{loadingMore?"Loading more…":moreError?"Try loading more again":"Load more posts"}</button>
        {moreError?<button className="ghost" type="button" disabled={draft.busy} onClick={()=>{if(window.confirm("Refresh this Cabin? This replaces the loaded pages with the newest posts."))setRevision(n=>n+1);}}>Refresh posts</button>:null}
      </div>:!error&&posts.length?<p className="panel small muted">No older posts in this Cabin right now.</p>:null}
    </>:null}
  </>;
}
export default function CabinPage() {
  const {me}=useMe();
  const params=useParams<{id:string}>();
  const id=params?.id;
  return me&&id?<CabinScreen key={me.id+":"+id} id={id} replyPolicy={me.replyPolicy}/>:null;
}
