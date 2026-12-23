"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import type { Cabin } from "@/lib/cabins";

function Directory() {
  const [cabins,setCabins]=useState<Cabin[] | null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    void api<{cabins:Cabin[]}>("/api/cabins",{signal:controller.signal,cache:"no-store"})
      .then(r=>{if(!controller.signal.aborted)setCabins(r.cabins)})
      .catch((e:Error)=>{if(!controller.signal.aborted)setError(e.message)});
    return ()=>controller.abort();
  },[]);
  return <>
    <div className="topbar spread"><h1>🛖 Cabins</h1><Link href="/jukebox" className="ghost">🎵 The Jukebox</Link></div>
    <p className="panel">Find your people. Join the Cabins that interest you and visit their dedicated feeds. Your memberships are private.</p>
    {error?<p className="panel error" role="alert">{error}</p>:null}
    {(!cabins&&!error)?<p className="empty" role="status">Loading Cabins…</p>:null}
    {cabins?.filter(c=>c.joined).length ? <h2 className="panel">Your Cabins</h2>:null}
    {cabins?.filter(c=>c.joined).map(c=><CabinCard cabin={c} key={c.id}/>)}
    {cabins?.some(c=>!c.joined)?<h2 className="panel">Explore Cabins</h2>:null}
    {cabins?.filter(c=>!c.joined).map(c=><CabinCard cabin={c} key={c.id}/>)}
  </>;
}
function CabinCard({cabin}:{cabin:Cabin}) {
  return <Link className="panel spread" href={`/cabins/${encodeURIComponent(cabin.id)}`}>
    <div><h2>{cabin.icon} {cabin.name}</h2><p className="small muted">{cabin.description}</p></div>
    <span className="badge">{cabin.joined?"Joined":"Explore"}</span>
  </Link>;
}
export default function CabinsPage() {
  const {me}=useMe();
  return me?<Directory key={me.id}/>:null;
}
