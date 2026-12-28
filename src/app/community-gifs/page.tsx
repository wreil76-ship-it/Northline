"use client";
import {useEffect,useState} from "react";
import {CommunityGifLibrary} from "@/components/CommunityGifLibrary";
import {api} from "@/lib/client";
export default function CommunityGifPage(){
 const [enabled,setEnabled]=useState<boolean|null>(null),[uploader,setUploader]=useState("");
 useEffect(()=>{let active=true;setUploader(new URLSearchParams(window.location.search).get("uploader")??"");api<{enabled:boolean}>("/api/community-gifs").then(data=>{if(active)setEnabled(data.enabled);}).catch(()=>{if(active)setEnabled(false);});return()=>{active=false;};},[]);
 return <><div className="topbar"><h1>Community GIF library</h1></div><section className="panel">{enabled===null?<p>Loading…</p>:enabled?<CommunityGifLibrary initialUploader={uploader}/>:<p>Community GIFs are not available.</p>}</section></>;
}
