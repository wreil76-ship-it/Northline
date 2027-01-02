"use client";
import {useEffect,useState} from "react";
import {CommunityGifLibrary} from "@/components/CommunityGifLibrary";
import {api} from "@/lib/client";
export default function CommunityGifPage(){
 const [enabled,setEnabled]=useState<boolean|null>(null),[uploader,setUploader]=useState(""),[kind,setKind]=useState<"gif"|"meme">("gif"),[mine,setMine]=useState(false);
 useEffect(()=>{let active=true;const params=new URLSearchParams(window.location.search);setUploader(params.get("uploader")??"");setKind(params.get("kind")==="meme"?"meme":"gif");setMine(params.get("mine")==="1");api<{enabled:boolean}>("/api/community-gifs").then(data=>{if(active)setEnabled(data.enabled);}).catch(()=>{if(active)setEnabled(false);});return()=>{active=false;};},[]);
 return <><div className="topbar"><h1>Community GIF library</h1></div><section className="panel">{enabled===null?<p>Loading…</p>:<CommunityGifLibrary key={String(enabled)} paused={!enabled} initialUploader={uploader} initialKind={kind} initialMine={mine}/>}</section></>;
}
