"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { Composer } from "@/components/Composer";
import styles from "./HomeFeed.module.css";
import { PostCard, addReplyCount, updatePostList, type Post } from "@/components/PostCard";
import { useMe, type Me } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { orderCampfire, readCampfireSeen, writeCampfireSeen } from "@/lib/campfire";
import { matchesCanadianLocation } from "@/lib/canadian-feed";
import {readCurrentPostReturn,clearPostReturn,sameReturnPost,allowedReturnPost,MAX_RETURN_PAGES} from "@/lib/post-return";

type FollowStatus = "accepted" | "pending";
type FeedTab = "campfire" | "latest" | "following";
const FEED_TABS = [["latest", "Latest"], ["following", "Following"], ["campfire", "The Campfire"]] as const;
const prefsKey = (id: string) => "giver:feed:" + id;
const seenKey = (id: string) => "giver:campfire-seen:" + id;

function readLocal(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeLocal(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Optional local preference. */ }
}

function HomeInner({ me }: { me: Me }) {
  const params = useSearchParams();
  const router = useRouter();
  const [tab, setTab] = useState<FeedTab>(() => {
    const returning = readCurrentPostReturn(me.id)?.feedTab;
    if (returning) return returning;
    const saved = readLocal(prefsKey(me.id));
    return saved === "campfire" || saved === "following" ? saved : "latest";
  });
  const feed = useRef<HTMLDivElement>(null);
  const seenInMemory = useRef(new Map<string, number>());
  function selectTab(next: FeedTab) {
    if (next === tab) return;
    clearPostReturn(window.history);
    setLoading(true);
    setTab(next);
    writeLocal(prefsKey(me.id), next);
  }
  const location = params?.get("location") || params?.get("province") || "";
  const canadaOnly = params?.get("scope") === "canada";
  const [locationOpen, setLocationOpen] = useState(false);
  const locationToggle = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(true);
  const [feedRevision, setFeedRevision] = useState(0);
  const [posts, setPosts] = useState<Post[]>([]);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [loadingMore,setLoadingMore]=useState(false);
  const [moreError,setMoreError]=useState("");
  const moreRequest=useRef<AbortController|null>(null);
  const feedGeneration=useRef(0);
  const [error, setError] = useState("");
  const [followStatus, setFollowStatus] = useState<Record<string, FollowStatus>>({});
  const [following, setFollowing] = useState<Set<string>>(new Set());
  const locked = useRef(new Set<string>());
  const [followMessage, setFollowMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function follow(handle: string) {
    if (locked.current.has(handle)) return;
    locked.current.add(handle);
    setFollowing(new Set(locked.current));
    setFollowMessage(null);
    try {
      const result = await api<{ status: FollowStatus }>(`/api/users/${encodeURIComponent(handle)}/relate`, {
        method: "POST",
        body: JSON.stringify({ action: "follow" }),
      });
      setFollowStatus((current) => ({ ...current, [handle]: result.status }));
      setFollowMessage({ text: result.status === "pending" ? `Follow request sent to @${handle}.` : `You’re now following @${handle}.`, error: false });
    } catch (err) {
      setFollowMessage({ text: (err as Error).message, error: true });
    } finally {
      locked.current.delete(handle);
      setFollowing(new Set(locked.current));
    }
  }

  function followAction(post: Post, ownHandle: string) {
    const { handle } = post.author;
    if (handle === ownHandle || post.hidden || post.removed) return null;
    const status = followStatus[handle] ?? post.author.followStatus;
    if (status) return <span className="badge">{status === "accepted" ? "Following" : "Requested"}</span>;
    const isBusy = following.has(handle);
    return <button className="ghost quick-follow" type="button" disabled={isBusy}
      aria-label={`Follow @${handle}`} onClick={() => void follow(handle)}>
      {isBusy ? "Following…" : "Follow"}
    </button>;
  }

  function setScope(canada: boolean) {
    if (canada === canadaOnly && !location) return;
    const next = new URLSearchParams(params?.toString());
    next.delete("location");
    next.delete("province");
    if (canada) next.set("scope", "canada");
    else next.delete("scope");
    const query = next.toString();
    router.replace(query ? `/\?${query}` : "/", { scroll: false });
  }

  function setLocation(value: string) {
    const next = new URLSearchParams(params?.toString());
    next.delete("province");
    next.delete("scope");
    const selected = value.trim();
    if (selected) next.set("location", selected);
    else next.delete("location");
    const query = next.toString();
    router.replace(query ? `/?${query}` : "/", { scroll: false });
  }

  function pageQuery(cursor?:string) {
    const query = new URLSearchParams({ tab: tab === "campfire" ? "latest" : tab });
    if (canadaOnly) query.set("scope", "canada");
    if (location) query.set("location", location);
    if(cursor)query.set("cursor",cursor);
    return "/api/feed?"+query.toString();
  }
  function arrange(page:Post[]) {
    if (tab !== "campfire") return page;
    const stored=readCampfireSeen(readLocal(seenKey(me.id)));
    const memory=readCampfireSeen(JSON.stringify([...seenInMemory.current]));
    return orderCampfire(page,new Set([...memory.keys(),...stored.keys()]));
  }
  function appendUnique(current:Post[],page:Post[]) {
    const eventKey=(post:Post)=>post.id+":"+(post.boostedBy??"");
    const existing=new Set(current.map(eventKey));
    const existingBoosts=new Set(current.filter(post=>post.boostedBy).map(post=>post.id));
    return [...current,...page.filter(post=>{
      const key=eventKey(post);
      if(existing.has(key)||(!post.boostedBy&&existingBoosts.has(post.id)))return false;
      existing.add(key);if(post.boostedBy)existingBoosts.add(post.id);return true;
    })];
  }
  useEffect(() => {
    const controller = new AbortController();
    const generation=++feedGeneration.current;
    moreRequest.current?.abort();moreRequest.current=null;
    setNextCursor(null);setLoadingMore(false);setMoreError("");
    setLoading(true);
    setError("");
    const marker=readCurrentPostReturn(me.id);
    api<{posts:Post[];nextCursor?:string|null}>(pageQuery(),{signal:controller.signal,cache:"no-store"})
      .then(async result=>{
        if(controller.signal.aborted||generation!==feedGeneration.current)return;
        let fresh=arrange(result.posts),cursor=result.nextCursor??null;
        if(marker&&marker.feedTab===tab){
          // A deep return may be on a later page. Re-fetch only current server
          // permitted pages, bounded to three total; never store or replay rows.
          for(let page=1;page<MAX_RETURN_PAGES&&cursor&&!fresh.some(post=>sameReturnPost(marker,post));page++){
            try{
              const next=await api<{posts:Post[];nextCursor?:string|null}>(pageQuery(cursor),{signal:controller.signal,cache:"no-store"});
              if(controller.signal.aborted||generation!==feedGeneration.current)return;
              fresh=appendUnique(fresh,arrange(next.posts));cursor=next.nextCursor??null;
            }catch{
              if(controller.signal.aborted||generation!==feedGeneration.current)return;
              break;
            }
          }
          if(!fresh.some(post=>allowedReturnPost(marker,post)))clearPostReturn(window.history,marker);
        }else if(marker){clearPostReturn(window.history,marker);}
        if(controller.signal.aborted||generation!==feedGeneration.current)return;
        setPosts(fresh);setNextCursor(cursor);
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted&&generation===feedGeneration.current) {
          if(marker)clearPostReturn(window.history,marker);
          setPosts([]); setError(err.message);
        }
      })
      .finally(() => { if (!controller.signal.aborted&&generation===feedGeneration.current) setLoading(false); });
    return () => {controller.abort();moreRequest.current?.abort();moreRequest.current=null;};
  }, [me.id, tab, location, canadaOnly, feedRevision]);

  async function loadMore(){
    if(!nextCursor||moreRequest.current||loading)return;
    const controller=new AbortController(),generation=feedGeneration.current;
    moreRequest.current=controller;setLoadingMore(true);setMoreError("");
    try{
      const result=await api<{posts:Post[];nextCursor?:string|null}>(pageQuery(nextCursor),{signal:controller.signal,cache:"no-store"});
      if(controller.signal.aborted||generation!==feedGeneration.current)return;
      const page=arrange(result.posts);
      setPosts(current=>appendUnique(current,page));
      setNextCursor(result.nextCursor??null);
    }catch(err){
      if(!controller.signal.aborted&&generation===feedGeneration.current)setMoreError((err as Error).message);
    }finally{
      if(moreRequest.current===controller){moreRequest.current=null;setLoadingMore(false);}
    }
  }

  useEffect(() => {
    if (tab !== "campfire" || loading || !feed.current || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver((entries) => {
      if (document.hidden) return;
      const ids: string[] = [];
      for (const entry of entries) {
        if (entry.intersectionRatio < 0.5) continue;
        const id = (entry.target as HTMLElement).dataset.campfirePost;
        if (id) ids.push(id);
        observer.unobserve(entry.target);
      }
      if (!ids.length) return;
      const seen = readCampfireSeen(readLocal(seenKey(me.id)));
      for (const [id, at] of seenInMemory.current) if (!seen.has(id)) seen.set(id, at);
      const next = writeCampfireSeen(seen, ids);
      seenInMemory.current = readCampfireSeen(next);
      writeLocal(seenKey(me.id), next);
    }, { threshold: 0.5 });
    for (const target of feed.current.querySelectorAll("[data-campfire-post]")) observer.observe(target);
    return () => observer.disconnect();
  }, [me.id, tab, loading, posts]);

  return (
    <>
      <div className={`topbar ${styles.tabsBar}`}>
        <h1 className="sr-only">Home</h1>
        <div className={`tabs ${styles.tabs}`} role="group" aria-label="Home feeds">
          {FEED_TABS.map(([value, label]) => (
            <button key={value} type="button" className={tab === value ? "active" : ""}
              aria-pressed={tab === value} onClick={() => selectTab(value)}>{label}</button>
          ))}
        </div>
      </div>
      <section className={styles.filters} aria-label="Feed filters">
        <div className={`chips ${styles.chips}`} role="group" aria-label="Swipe for more feed filters">
          <button type="button" className={!location && !canadaOnly ? "active" : ""}
            aria-pressed={!location && !canadaOnly} onClick={() => setScope(false)}>Anywhere</button>
          <button type="button" className={canadaOnly ? "active" : ""}
            aria-pressed={canadaOnly} onClick={() => setScope(true)}>🇨🇦 Canada only</button>
          <button type="button" onClick={() => router.push("/cabins")}>🛖 Cabins</button>
          <button type="button" onClick={() => router.push("/news")}>Trending News</button>
          <button type="button" onClick={() => router.push("/search")}>Trending</button>
          <button ref={locationToggle} type="button" aria-expanded={locationOpen} aria-controls="home-location-options"
            className={location ? "active" : ""} onClick={() => setLocationOpen(open => !open)}>{location ? `Location: ${location}` : "Location"}</button>
        </div>
        <form id="home-location-options" key={location || "anywhere"} className={`home-location-filter ${styles.locationFilter}`} hidden={!locationOpen} onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("location");
          setLocation(typeof value === "string" ? value : "");
          setLocationOpen(false);
          requestAnimationFrame(() => locationToggle.current?.focus({ preventScroll: true }));
        }}>
          <label htmlFor="home-location">Filter by city, region or country (optional)</label>
          <div className="row">
            <input id="home-location" name="location" className="field" defaultValue={location}
              placeholder="Anywhere" maxLength={40} />
            <button type="submit" className="ghost">Apply location</button>
          </div>
        </form>
        {tab === "campfire" ? (
          <div className={`row ${styles.filterInfo}`}>
            <p className="small muted">Within each batch, recent posts you haven’t seen come first. What you’ve seen stays in this browser.</p>
            <button className="ghost" type="button" disabled={loading} onClick={() => setFeedRevision((value) => value + 1)}>Refresh</button>
          </div>
        ) : null}
        {canadaOnly ? <p className={`small muted ${styles.filterInfo}`}>Shows posts with a Canadian location shared by the author. No GPS used.</p> : null}
      </section>
      <Composer
        compact
        defaultReplyControl={me.replyPolicy}
        onPosted={() => {
          setFeedRevision((value) => value + 1);
        }}
      />
      {error ? <p className="panel error">{error}</p> : null}
      {followMessage ? <p className={followMessage.error ? "panel error" : "sr-only"}
        role={followMessage.error ? "alert" : "status"}>{followMessage.text}</p> : null}
      {loading ? <div className="empty" role="status">Loading feed…</div> : null}
      {!loading && !error && posts.length === 0 ? (
        <div className="empty">
          {canadaOnly ? "No posts with a Canadian location here yet. Switch to Anywhere to see more."
            : location ? "No posts from this location yet." : "The feed is quiet. Write the first post on Giv’er."}
        </div>
      ) : null}
      <div ref={feed}>
        {!loading && posts.map((post) => (
          <PostCard
            returnFeedTab={tab}
            key={`${post.id}-${post.boostedBy ?? "orig"}`}
            post={post}
            onQuotePosted={(created) => {
              if (created.replyToId || created.cabinId || created.removed || created.hidden) return;
              if (location && created.province?.toLowerCase() !== location.toLowerCase()) return;
              if (canadaOnly && !matchesCanadianLocation(created.province)) return;
              setPosts((current) => current.some((item) => item.id === created.id) ? current : [created, ...current]);
            }}
            authorAction={followAction(post, me.handle)}
            trackCampfire={tab === "campfire"}
            onReplyPosted={(reply) => {
              setPosts((current) => current.map((item) => addReplyCount(item, reply.replyToId ?? "")));
            }}
            onChange={(next) => {
              setPosts((current) => updatePostList(current, next));
            }}
          />
        ))}
      </div>
      {!loading&&nextCursor?<div className="panel stack">
        {moreError?<p className="error" role="alert">{moreError}</p>:null}
        <button className="ghost" type="button" disabled={loadingMore} onClick={()=>void loadMore()}>{loadingMore?"Loading more…":moreError?"Try loading more again":"Load more posts"}</button>
        {moreError?<button className="ghost" type="button" onClick={()=>{if(window.confirm("Refresh this feed? This replaces the loaded pages with the newest posts."))setFeedRevision(value=>value+1);}}>Refresh feed</button>:null}
      </div>:!loading&&!error&&posts.length?<p className="panel small muted">No older posts in this view right now.</p>:null}
    </>
  );
}

export default function HomePage() {
  const { me } = useMe();
  if (!me) return null;
  return (
    <Suspense fallback={<div className="empty">Loading the square…</div>}>
      <HomeInner key={me.id} me={me} />
    </Suspense>
  );
}
