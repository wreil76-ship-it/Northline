"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import {useMe} from "@/components/AppFrame";
import {api} from "@/lib/client";
import type {NewsRegion,NewsResult} from "@/lib/trending-news";

function NewsScreen(){
  const [region,setRegion]=useState<NewsRegion>("canada");
  const [revision,setRevision]=useState(0);
  const [result,setResult]=useState<NewsResult|null>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    setFailed(false);
    api<NewsResult>("/api/news?region="+region,{signal:controller.signal,cache:"no-store"})
      .then(data=>{if(!controller.signal.aborted)setResult(data)})
      .catch(()=>{if(!controller.signal.aborted)setFailed(true)});
    return()=>controller.abort();
  },[region,revision]);
  useEffect(()=>{
    const update=()=>{if(!document.hidden)setRevision(n=>n+1)};
    const timer=window.setInterval(update,5*60_000);
    document.addEventListener("visibilitychange",update);
    return()=>{clearInterval(timer);document.removeEventListener("visibilitychange",update)};
  },[]);
  return <>
    <div className="topbar spread"><h1>Trending News</h1><Link href="/" className="ghost">Home</Link></div>
    <div className="panel stack"><Link href="/local-alerts" className="ghost">Local Alerts</Link><p className="small muted">Official weather alerts and planned road closure information.</p></div>
    <div className="panel">
      <div className="chips" style={{flexWrap:"wrap"}}>
        <button type="button" aria-pressed={region==="canada"} className={region==="canada"?"active":""} onClick={()=>{if(region!=="canada"){setResult(null);setRegion("canada")}}}>🇨🇦 Canada</button>
        <button type="button" aria-pressed={region==="world"} className={region==="world"?"active":""} onClick={()=>{if(region!=="world"){setResult(null);setRegion("world")}}}>🌎 World</button>
        <button type="button" className="ghost" onClick={()=>setRevision(n=>n+1)}>Refresh</button>
      </div>
      <p className="small muted">{region==="canada"?"Recent stories from selected Canadian news outlets.":"Recent stories from selected international news outlets."} Newest coverage first, with similar headlines grouped. Checks automatically while this page is open. This is a snapshot of coverage, not a fact check or a global popularity ranking.</p>
      <p className="small muted">Powered by <a href="https://freenewsapi.io/" target="_blank" rel="noopener noreferrer">FreeNewsApi.io</a>. Open the original publisher for the full story. Some outlets may require a subscription.</p>
      {result?.updatedAt?<p className="small muted">Last checked: {new Date(result.updatedAt).toLocaleString()}{result.stale?" · Showing the last available update.":""}</p>:null}
    </div>
    {failed||result?.unavailable?<p role="status" className="panel muted">News is temporarily unavailable. Please check back.</p>:!result?<p role="status" className="empty">Loading news…</p>:!result.stories.length?<p className="empty">No recent matching stories are available.</p>:result.stories.map(story=><section className="panel" key={story.articles[0].url}>
      <p className="small muted">{story.outletCount>1?"Similar coverage from "+story.outletCount+" outlets":"Recent coverage"}</p>
      {story.articles.map(article=><div key={article.url} style={{padding:"10px 0",overflowWrap:"anywhere"}}>
        <a href={article.url} target="_blank" rel="noopener noreferrer nofollow"><b>{article.title}</b></a>
        <div className="small muted">{article.source} · Published {new Date(article.publishedAt).toLocaleString()}</div>
      </div>)}
    </section>)}
  </>;
}
export default function NewsPage(){const{me}=useMe();return me?<NewsScreen key={me.id}/>:null}
