"use client";
import Link from "next/link";
import {useEffect,useState} from "react";
import {useMe} from "@/components/AppFrame";
import {api} from "@/lib/client";
import type {NewsRegion,NewsResult} from "@/lib/trending-news";

function NewsScreen(){
  const [region,setRegion]=useState<NewsRegion>("canada");
  const [revision,setRevision]=useState(0);
  const [response,setResult]=useState<{region:NewsRegion;data:NewsResult}|null>(null);
  const result=response?.region===region?response.data:null;
  const [failed,setFailed]=useState(false);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true,request:AbortController|undefined,retry:number|undefined,timeout:number|undefined;
    const deadline=performance.now()+45_000;
    setFailed(false);setBusy(true);
    async function load(){
      if(!active||document.hidden)return;
      const controller=new AbortController();request=controller;
      const requestTimeout=window.setTimeout(()=>{controller.abort();if(active){setFailed(true);setBusy(false);}},Math.min(8_000,Math.max(1,deadline-performance.now())));timeout=requestTimeout;
      try {
        const data=await api<NewsResult>("/api/news?region="+region+"&wait=short",{signal:controller.signal,cache:"no-store"});
        if(!active||controller.signal.aborted)return;
        setResult({region,data});
        if(data.refreshing&&performance.now()+5_000<deadline&&!document.hidden){
          retry=window.setTimeout(()=>void load(),5_000);
        }else{
          setBusy(false);
          if(data.refreshing)setFailed(true);
        }
      }catch{
        if(active){setFailed(true);setBusy(false);}
      }finally{window.clearTimeout(requestTimeout);if(request===controller)request=undefined;}
    }
    void load();
    return()=>{active=false;request?.abort();window.clearTimeout(retry);window.clearTimeout(timeout);};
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
        <button type="button" className="ghost" disabled={busy} onClick={()=>setRevision(n=>n+1)}>Refresh</button>
      </div>
      <p className="small muted">{region==="canada"?"Recent stories from selected Canadian news outlets.":"Recent stories from selected international news outlets."} Newest coverage first, with similar headlines grouped. Checks automatically while this page is open. This is a snapshot of coverage, not a fact check or a global popularity ranking.</p>
      <p className="small muted">Powered by <a href="https://freenewsapi.io/" target="_blank" rel="noopener noreferrer">FreeNewsApi.io</a>. Open the original publisher for the full story. Some outlets may require a subscription.</p>
      {result?.updatedAt?<p className="small muted">Last checked: {new Date(result.updatedAt).toLocaleString()}{result.stale||failed?" · Showing the last available update.":""}</p>:null}
    </div>
    {busy?<p role="status" className="small muted">{result?.updatedAt?"Checking for newer headlines…":"Checking headlines. This can take a moment…"}</p>:null}
    {failed||result?.unavailable?<p role="status" className="panel muted">News is temporarily unavailable. Please check back or refresh.</p>:null}
    {!busy&&!failed&&result&&!result.unavailable&&!result.stories.length?<p className="empty">No recent matching stories are available.</p>:null}
    {result?.stories.map(story=>{
      // An already-rendered snapshot cannot keep expired headlines on screen
      // following a provider error or timed-out refresh.
      const articles=story.articles.filter(article=>Date.parse(article.publishedAt)>=Date.now()-24*60*60_000);
      if(!articles.length)return null;
      return <section className="panel" key={story.articles[0].url}>
      <p className="small muted">{articles.length>1?"Similar coverage from "+articles.length+" outlets":"Recent coverage"}</p>
      {articles.map(article=><div key={article.url} style={{padding:"10px 0",overflowWrap:"anywhere"}}>
        <a href={article.url} target="_blank" rel="noopener noreferrer nofollow"><b>{article.title}</b></a>
        <div className="small muted">{article.source} · Published {new Date(article.publishedAt).toLocaleString()}</div>
      </div>)}
    </section>})}
  </>;
}
export default function NewsPage(){const{me}=useMe();return me?<NewsScreen key={me.id}/>:null}
