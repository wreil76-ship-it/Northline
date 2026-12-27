"use client";
import {useEffect,useState,useRef} from "react";
import {api} from "@/lib/client";
import {PostCard,addReplyCount,applyPostUpdate,updatePostList,type Post} from "@/components/PostCard";

type Thread={post:Post;parent:Post|null;replies:Post[]};
function validTrackPost(post:Post,id:string){return post.id===id&&post.cabinId==="music"&&!post.replyToId&&!post.hidden&&!post.removed;}
function directReplies(replies:Post[],id:string){return replies.filter(p=>p.replyToId===id&&p.cabinId==="music"&&!p.removed);}

// A track's existing Music Cabin thread, never a new top-level queue item.
// The existing thread and reply APIs enforce member visibility, moderation,
// blocks, reply policy and inherited cabin scope.
export function JukeboxDiscussion({trackId,title,onChange,onReply,onUnavailable}:{trackId:string;title:string;onChange:(p:Post)=>void;onReply:(p:Post)=>void;onUnavailable:()=>void}){
  const [thread,setThread]=useState<Thread|null>(null);
  const [error,setError]=useState("");
  const generation=useRef(0);
  const callbacks=useRef({onChange,onReply,onUnavailable});
  callbacks.current={onChange,onReply,onUnavailable};
  useEffect(()=>{
    let pending:AbortController|undefined;
    setThread(null);setError("");
    const refresh=()=>{
      if(document.hidden||pending)return;
      const controller=new AbortController();pending=controller;const version=generation.current;
      void api<Thread>("/api/posts/"+encodeURIComponent(trackId),{cache:"no-store",signal:controller.signal}).then(data=>{
        if(controller.signal.aborted||version!==generation.current)return;
        if(!validTrackPost(data.post,trackId)){setThread(null);callbacks.current.onUnavailable();return;}
        setThread({post:data.post,parent:null,replies:directReplies(data.replies,trackId)});setError("");
      }).catch(()=>{
        if(controller.signal.aborted)return;
        setThread(null);setError("This discussion is unavailable.");
        callbacks.current.onUnavailable();
      }).finally(()=>{if(pending===controller)pending=undefined;});
    };
    refresh();
    const timer=window.setInterval(refresh,30000);
    document.addEventListener("visibilitychange",refresh);
    return()=>{pending?.abort();clearInterval(timer);document.removeEventListener("visibilitychange",refresh);};
  },[trackId]);
  function change(next:Post){
    generation.current+=1;
    if(next.id===trackId&&(next.hidden||next.removed)){setThread(null);onChange(next);onUnavailable();return;}
    setThread(current=>current?{...current,post:{...applyPostUpdate(current.post,next),...(next.removed&&next.replyToId===trackId?{replyCount:Math.max(0,current.post.replyCount-1)}:{})},replies:updatePostList(current.replies,next)}:current);
    onChange(next);
  }
  function replied(next:Post){
    if(!next.replyToId||next.cabinId!=="music")return;
    generation.current+=1;
    setThread(current=>{
      if(!current)return current;
      const existing=current.replies.map(p=>addReplyCount(p,next.replyToId!));
      return {...current,post:addReplyCount(current.post,next.replyToId!),replies:next.replyToId===trackId&&!existing.some(p=>p.id===next.id)?[...existing,next]:existing};
    });
    onReply(next);
  }
  return <section className="panel jukebox-discussion" aria-label="Track discussion">
    <h2>Discuss this song</h2>
    <p className="small muted">{title} · Replies stay with this track in the Music Cabin.</p>
    {error?<p role="alert" className="small error">{error}</p>:null}
    {!thread&&!error?<p role="status" className="small muted">Loading discussion…</p>:null}
    {thread?<><PostCard post={thread.post} onChange={change} onReplyPosted={replied} replyInitiallyOpen/>
      <h3>Replies</h3>
      {!thread.replies.length?<p className="small muted">No replies yet. Start the conversation.</p>:null}
      {thread.replies.map(p=><PostCard key={p.id} post={p} onChange={change} onReplyPosted={replied}/>)}
    </>:null}
  </section>;
}
