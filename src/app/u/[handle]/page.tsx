"use client";

import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { useParams } from "next/navigation";
import { useEffect, useState, useRef } from "react";
import { ProfilePhoto } from "@/components/ProfilePhoto";
import { PostCard, addReplyCount, updatePostList, type Post } from "@/components/PostCard";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { CHILD_SAFETY_REPORT_CATEGORY, CHILD_SAFETY_REPORT_WARNING, REPORT_CATEGORIES } from "@/lib/report-categories";
import { locationLabel } from "@/lib/location";

const SECTIONS = [
  { id: "posts", label: "Posts", empty: "No posts yet." },
  { id: "replies", label: "Replies", empty: "No visible replies yet." },
  { id: "media", label: "Media", empty: "No visible posts with media yet." },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

type Profile = {
  handle: string;
  displayName: string;
  founderBadge?: boolean;
  bio: string;
  province: string | null;
  avatarColor: string;
  avatarUrl: string | null;
  createdAt: string;
  visibility: string;
  followers: number | null;
  following: number | null;
  postCount: number | null;
  followStatus: string | null;
  radar?: boolean;
  pinning?: boolean;
  pinnedPostId?: string | null;
  muted: boolean;
  blocked: boolean;
  isSelf: boolean;
  canView: boolean;
};

export default function ProfilePage() {
  const { me } = useMe();
  const handle = useParams<{ handle: string }>()?.handle;
  if (!me || !handle) return null;
  return <ProfileView key={`${me.id}:${handle}`} handle={handle} />;
}

function ProfileView({ handle }: { handle: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [results, setResults] = useState<{ tab: Section; posts: Post[]; nextCursor:string|null } | null>(null);
  const [loadingMore,setLoadingMore]=useState(false),[moreError,setMoreError]=useState("");
  const moreRequest=useRef<AbortController|null>(null),generation=useRef(0);
  const [tab, setTab] = useState<Section>("posts");
  const [reload, setReload] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [category, setCategory] = useState("impersonation");
  const path = `/api/users/${encodeURIComponent(handle)}`;

  useEffect(() => {
    const controller = new AbortController(),g=++generation.current;
    moreRequest.current?.abort();moreRequest.current=null;setLoadingMore(false);setMoreError("");
    api<{profile:Profile;posts:Post[];nextCursor?:string|null}>(`${path}?tab=${tab}`,{signal:controller.signal,cache:"no-store"})
      .then(data=>{
        if(controller.signal.aborted||g!==generation.current)return;
        setProfile(data.profile);
        setResults({tab,posts:data.posts,nextCursor:data.nextCursor??null});
        setLoadError("");
      })
      .catch((err:Error)=>{
        if(controller.signal.aborted||g!==generation.current)return;
        setProfile(null);setResults(null);setLoadError(err.message);
      });
    return()=>{controller.abort();moreRequest.current?.abort();moreRequest.current=null;};
  }, [path, tab, reload]);

  async function loadMore(){
    const cursor=results?.tab===tab?results.nextCursor:null;
    if(!cursor||moreRequest.current||busy)return;
    const controller=new AbortController(),g=generation.current;
    moreRequest.current=controller;setLoadingMore(true);setMoreError("");
    try{
      const data=await api<{profile:Profile;posts:Post[];nextCursor?:string|null}>(`${path}?tab=${tab}&cursor=${encodeURIComponent(cursor)}`,{signal:controller.signal,cache:"no-store"});
      if(controller.signal.aborted||g!==generation.current)return;
      if(!data.profile.canView){setProfile(data.profile);setResults({tab,posts:[],nextCursor:null});return;}
      setProfile(prev=>({...data.profile,pinnedPostId:prev?.pinnedPostId??null}));
      setResults(prev=>{
        if(prev?.tab!==tab)return prev;
        const seen=new Set(prev.posts.map(item=>item.id));
        return {tab,posts:[...prev.posts,...data.posts.filter(item=>{if(seen.has(item.id))return false;seen.add(item.id);return true;})],nextCursor:data.nextCursor??null};
      });
    }catch(e){
      if(controller.signal.aborted||g!==generation.current)return;
      const message=(e as Error).message;
      if(message==="Account not found."){setProfile(null);setResults(null);setLoadError(message);}
      else setMoreError(message);
    }finally{
      if(moreRequest.current===controller){moreRequest.current=null;setLoadingMore(false);}
    }
  }

  async function runAction(action: () => Promise<unknown>, refresh = false) {
    setBusy(true);
    setActionError("");
    try {
      await action();
      if (refresh) {
        setResults(null);
        setReload((value) => value + 1);
      }
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function relate(action: string) {
    return runAction(() => api(`${path}/relate`, { method: "POST", body: JSON.stringify({ action }) }), true);
  }

  const joinDate = profile ? new Date(profile.createdAt) : null;
  const joined = joinDate && Number.isFinite(joinDate.getTime())
    ? new Intl.DateTimeFormat("en-CA", { month: "long", year: "numeric", timeZone: "UTC" }).format(joinDate)
    : null;
  const location = profile ? locationLabel(profile.province) : "";
  const current = results?.tab === tab ? results : null;

  return (
    <>
      <div className="topbar">
        <div className="profile-topbar">
          <Link href="/" className="ghost profile-back" aria-label="Back to home feed">←</Link>
          <div>
            <h1>{profile?.displayName ?? "Profile"}</h1>
            {profile?.postCount != null ? (
              <div className="small muted">{profile.postCount} {profile.postCount === 1 ? "post" : "posts"}</div>
            ) : null}
          </div>
        </div>
      </div>
      {loadError ? <p className="panel error" role="alert">{loadError} <button className="ghost" onClick={() => {
        setLoadError("");
        setReload((value) => value + 1);
      }}>Try again</button></p> : null}
      {!profile && !loadError ? <div className="empty" role="status">Loading profile…</div> : null}
      {profile ? (
        <section className="profile-header" aria-label={`About @${profile.handle}`}>
          <div className="profile-cover" aria-hidden="true" />
          <div className="profile-body">
            <div className="profile-actions">
              <ProfilePhoto key={`${profile.handle}:${profile.avatarUrl}:${profile.canView}`} name={profile.displayName} handle={profile.handle} color={profile.avatarColor} src={profile.avatarUrl} canView={profile.canView} />
              {profile.isSelf ? (
                <Link className="primary profile-edit" href="/profile/edit">Edit profile</Link>
              ) : (
                <div className="row profile-controls">
                  <button className={profile.followStatus ? "ghost" : "primary"} disabled={busy || profile.blocked} onClick={() => relate(profile.followStatus ? "unfollow" : "follow")}>
                    {profile.followStatus === "pending" ? "Requested" : profile.followStatus ? "Following" : "Follow"}
                  </button>
                  {profile.followStatus === "accepted" && profile.canView && !profile.blocked && !profile.muted ? (
                    <button type="button" className={profile.radar ? "primary" : "ghost"} disabled={busy}
                      aria-pressed={Boolean(profile.radar)} aria-label={profile.radar ? "Turn off new post alerts" : "Turn on new post alerts"}
                      onClick={() => relate(profile.radar ? "radar-off" : "radar-on")}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" style={{verticalAlign:"middle",marginRight:5}}>
                        <circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="5"/><path d="M12 12l7-7"/><circle cx="16" cy="8" r="1.5" fill="currentColor"/>
                      </svg>{profile.radar ? "On my radar" : "Radar"}
                    </button>
                  ) : null}
                  <Link className="ghost profile-edit" href={`/messages/${encodeURIComponent(profile.handle)}`}>Message</Link>
                  <button className="ghost" disabled={busy} onClick={() => relate(profile.muted ? "unmute" : "mute")}>{profile.muted ? "Unmute" : "Mute"}</button>
                  <button className="danger" disabled={busy} onClick={() => relate(profile.blocked ? "unblock" : "block")}>{profile.blocked ? "Unblock" : "Hard block"}</button>
                  <button className="ghost" disabled={busy} aria-expanded={reportOpen} aria-controls="profile-report" onClick={() => setReportOpen((value) => !value)}>Report</button>
                </div>
              )}
            </div>
            <h2 className="profile-name">{profile.displayName} <FounderBadge earned={profile.founderBadge} /></h2>
            <div className="row muted">
              <span>@{profile.handle}</span>
              {profile.visibility !== "public" ? <span className="badge">Approved followers only</span> : null}
            </div>
            {profile.bio ? <p className="profile-bio">{profile.bio}</p> : null}
            {location || joined ? (
              <div className="row small muted profile-meta">
                {location ? <span>{location}</span> : null}
                {joined && joinDate ? <time dateTime={joinDate.toISOString()}>Joined {joined}</time> : null}
              </div>
            ) : null}
            <div className="row small muted profile-meta">
              {profile.followers === null ? <span>Crew and Crowd hidden</span> : (
                <>
                  <Link className="follow-count" href={`/u/${encodeURIComponent(profile.handle)}/following`} aria-label={`Crew: ${profile.following} accounts this person follows`}><strong>{profile.following}</strong> Crew</Link>
                  <Link className="follow-count" href={`/u/${encodeURIComponent(profile.handle)}/followers`} aria-label={`Crowd: ${profile.followers} accounts following this person`}><strong>{profile.followers}</strong> Crowd</Link>
                </>
              )}
            </div>
            {actionError ? <p className="error" role="alert">{actionError}</p> : null}
            {reportOpen ? (
              <div className="stack profile-meta" id="profile-report">
                <label htmlFor="profile-report-reason">Reason for reporting</label>
                <select className="field" id="profile-report-reason" value={category} onChange={(event) => setCategory(event.target.value)}>
                  {REPORT_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                {category === CHILD_SAFETY_REPORT_CATEGORY ? <p className="small muted">{CHILD_SAFETY_REPORT_WARNING}</p> : null}
                <button className="primary" disabled={busy} onClick={() => runAction(async () => {
                  await api("/api/reports", { method: "POST", body: JSON.stringify({ targetType: "profile", handle: profile.handle, category }) });
                  setReportOpen(false);
                })}>
                  Submit profile report
                </button>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
      {profile && !profile.canView ? <div className="empty">This account is visible to approved followers only.</div> : null}
      {profile?.canView ? (
        <>
          <div className="profile-tabs" role="group" aria-label="Profile activity">
            {SECTIONS.map((section) => (
              <button key={section.id} type="button" aria-pressed={tab === section.id} aria-controls="profile-activity" onClick={() => setTab(section.id)}>
                {section.label}
              </button>
            ))}
          </div>
          <section id="profile-activity" aria-label={SECTIONS.find((section) => section.id === tab)?.label} aria-busy={!current||loadingMore}>
            {!current ? <div className="empty" role="status">Loading activity…</div> : null}
            {current?.posts.length === 0 ? <div className="empty">{SECTIONS.find((section) => section.id === tab)?.empty}</div> : null}
            {current?.posts.map((post) => (
              <div key={post.id}>
              {tab === "posts" && (profile.pinnedPostId === post.id || (profile.isSelf && profile.pinning)) ? (
                <div className="row small muted" style={{padding:"8px 16px",justifyContent:"space-between"}}>
                  {profile.pinnedPostId === post.id ? <span>📌 Pinned post</span> : <span />}
                  {profile.isSelf && profile.pinning && !post.removed && !post.hidden && !post.replyToId ? (
                    <button className="ghost" disabled={busy} onClick={() => runAction(() => api(`/api/posts/${encodeURIComponent(post.id)}/pin`, {method: profile.pinnedPostId === post.id ? "DELETE" : "POST"}), true)}>
                      {profile.pinnedPostId === post.id ? "Unpin from profile" : "Pin to profile"}
                    </button>
                  ) : null}
                </div>
              ) : null}
              <PostCard post={post} onReplyPosted={(reply) => {
                setResults((value) => value?.tab === tab ? { ...value, posts: value.posts.map((item) => addReplyCount(item, reply.replyToId ?? "")) } : value);
              }} onChange={(next) => {
                setResults((value) => value?.tab === tab
                  ? { ...value, posts: updatePostList(value.posts, next) } : value);
                if (next.removed && !post.replyToId && !post.hidden) {
                  setProfile((value) => value?.postCount != null
                    ? { ...value, pinnedPostId: value.pinnedPostId === next.id ? null : value.pinnedPostId, postCount: Math.max(0, value.postCount - 1) } : value);
                }
              }} />
              </div>
            ))}
            {current?.nextCursor?<div className="panel stack">
              {moreError?<p className="error" role="alert">{moreError}</p>:null}
              <button className="ghost" type="button" disabled={loadingMore||busy} onClick={()=>void loadMore()}>{loadingMore?"Loading more…":moreError?"Try loading more again":"Load more posts"}</button>
              {moreError?<button className="ghost" type="button" onClick={()=>{if(window.confirm("Refresh this profile tab? This replaces the loaded pages with the newest activity.")){setResults(null);setReload(value=>value+1);}}}>Refresh activity</button>:null}
            </div>:current?.posts.length?<p className="panel small muted">No older activity in this view right now.</p>:null}
          </section>
        </>
      ) : null}
    </>
  );
}
