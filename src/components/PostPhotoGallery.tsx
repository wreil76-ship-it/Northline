"use client";

import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from "react";

const VALID_ID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const imageURL=(id:string)=>"/api/media/"+encodeURIComponent(id);
const imageTypes=new Set(["image/webp","image/jpeg","image/png","image/gif"]);
const limit=8*1024*1024;
export function orderedGalleryIds(ids:string[]){
  return [...new Set(ids.filter(id=>VALID_ID.test(id)))].slice(0,4);
}

// One viewer for this post's already-authorized ordered photos; no discovery
// of other media, no adjacent prefetch, and no persistent cache or object URL.
export function PostPhotoGallery({ids,quoted=false}:{ids:string[];quoted?:boolean}){
  const dialog=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement|null>(null);
  const scroll=useRef<{x:number;y:number}|null>(null);
  const swipe=useRef<{id:number;x:number;y:number}|null>(null);
  const [selected,setSelected]=useState<number|null>(null);
  const [image,setImage]=useState<{id:string;src:string}|null>(null);
  const [failed,setFailed]=useState(false);
  const current=selected===null?null:ids[selected]??null;
  const label=quoted?"Quoted post photo gallery":"Post photo gallery";
  useEffect(()=>{
    if(!current)return;
    const controller=new AbortController();let objectURL:string|null=null;
    setImage(null);setFailed(false);
    void (async()=>{
      try{
        const response=await fetch(imageURL(current),{credentials:"same-origin",cache:"no-store",redirect:"error",signal:controller.signal});
        const type=(response.headers.get("content-type")??"").split(";")[0].trim().toLowerCase();
        const length=Number(response.headers.get("content-length")??0);
        if(!response.ok||!imageTypes.has(type)||length>limit)throw new Error("Unavailable");
        const blob=await response.blob();
        if(controller.signal.aborted)return;
        if(blob.size===0||blob.size>limit)throw new Error("Unavailable");
        objectURL=URL.createObjectURL(blob);setImage({id:current,src:objectURL});
      }catch{if(!controller.signal.aborted)setFailed(true);}
    })();
    return()=>{controller.abort();if(objectURL)URL.revokeObjectURL(objectURL);};
  },[current]);
  useEffect(()=>()=>{if(dialog.current?.open)dialog.current.close();},[]);
  useEffect(()=>{
    if(selected===null)return;
    const key=(event:KeyboardEvent)=>{
      if(!dialog.current?.open)return;
      if(event.key==="ArrowLeft"){event.preventDefault();setSelected(i=>i===null?i:Math.max(0,i-1));}
      else if(event.key==="ArrowRight"){event.preventDefault();setSelected(i=>i===null?i:Math.min(ids.length-1,i+1));}
    };
    document.addEventListener("keydown",key);return()=>document.removeEventListener("keydown",key);
  },[selected,ids.length]);
  function open(index:number,button:HTMLButtonElement){
    if(!dialog.current||dialog.current.open)return;
    trigger.current=button;scroll.current={x:window.scrollX,y:window.scrollY};
    setFailed(false);setImage(null);setSelected(index);dialog.current.showModal();
  }
  function close(){
    setSelected(null);setImage(null);setFailed(false);swipe.current=null;
    const button=trigger.current,pos=scroll.current;
    trigger.current=null;scroll.current=null;
    if(button?.isConnected){
      button.focus({preventScroll:true});
      if(pos)requestAnimationFrame(()=>{if(button.isConnected)window.scrollTo(pos.x,pos.y);});
    }
  }
  function move(delta:number){
    setSelected(index=>{
      if(index===null)return index;
      const next=Math.max(0,Math.min(ids.length-1,index+delta));
      return next;
    });
    swipe.current=null;
  }
  function start(event:ReactPointerEvent<HTMLDivElement>){
    if(!event.isPrimary||event.button!==0){swipe.current=null;return;}
    swipe.current={id:event.pointerId,x:event.clientX,y:event.clientY};
    try{event.currentTarget.setPointerCapture(event.pointerId);}catch{/* optional */}
  }
  function finish(event:ReactPointerEvent<HTMLDivElement>){
    const from=swipe.current;swipe.current=null;
    if(!from||from.id!==event.pointerId)return;
    const dx=event.clientX-from.x,dy=event.clientY-from.y;
    if(Math.abs(dx)>=45&&Math.abs(dx)>Math.abs(dy)*1.25)move(dx<0?1:-1);
  }
  return <>
    <div className="photo-grid">
      {ids.map((id,index)=><div key={id} className="photo-cell" aria-label={`Photo ${index+1} of ${ids.length}`}>
        <button type="button" className="post-photo-trigger" onClick={event=>open(index,event.currentTarget)}
          aria-label={`Enlarge ${quoted?"quoted ":""}photo ${index+1} of ${ids.length}`} aria-haspopup="dialog">
          <img src={imageURL(id)} alt={`${quoted?"Quoted post":"Post"} photo ${index+1} of ${ids.length}`} loading="lazy"/>
          <span className="post-photo-enlarge" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg></span>
        </button>
      </div>)}
    </div>
    <dialog ref={dialog} className="post-photo-viewer post-photo-gallery-viewer" aria-label={label} onClose={close}>
      <header className="post-photo-viewer-bar gallery-viewer-bar">
        {selected!==null?<div role="status" aria-live="polite">Photo {selected+1} of {ids.length}</div>:null}
        <button type="button" onClick={()=>dialog.current?.close()} aria-label="Close photo gallery"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
      </header>
      <div className="post-photo-stage gallery-photo-stage" onPointerDown={start} onPointerUp={finish} onPointerCancel={()=>{swipe.current=null;}}>
        {current&&image?.id===current&&!failed?<img key={image.src} src={image.src} alt={`${quoted?"Quoted post":"Post"} photo ${(selected??0)+1} of ${ids.length}`} draggable={false} onError={()=>setFailed(true)}/>:null}
        {current&&failed?<div role="status">This photo couldn’t be loaded.</div>:null}
        {current&&!failed&&image?.id!==current?<div role="status">Loading photo…</div>:null}
      </div>
      <footer className="gallery-viewer-actions">
        <button type="button" className="ghost" aria-label="Previous photo" disabled={selected===null||selected===0} onClick={()=>move(-1)}>‹ Previous</button>
        <button type="button" className="ghost" aria-label="Next photo" disabled={selected===null||selected===ids.length-1} onClick={()=>move(1)}>Next ›</button>
      </footer>
    </dialog>
  </>;
}
