"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PostCard, type Post } from "@/components/PostCard";
import { Avatar } from "@/components/Avatar";
import { useMe } from "@/components/AppFrame";
import { api } from "@/lib/client";
import { locationLabel } from "@/lib/location";

type Profile = {
  handle: string;
  displayName: string;
  bio: string;
  province: string | null;
  avatarColor: string;
  avatarUrl: string | null;
  followers: number | null;
  following: number | null;
  postCount: number;
  followStatus: string | null;
  muted: boolean;
  blocked: boolean;
  isSelf: boolean;
  canView: boolean;
  role: string;
};

export default function ProfilePage() {
  const { me } = useMe();
  const params = useParams<{ handle: string }>();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [error, setError] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const [category, setCategory] = useState("impersonation");

  async function load() {
    try {
      const data = await api<{ profile: Profile; posts: Post[] }>(`/api/users/${params.handle}`);
      setProfile(data.profile);
      setPosts(data.posts);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    if (me) load();
  }, [me, params.handle]);

  async function relate(action: string) {
    await api(`/api/users/${params.handle}/relate`, { method: "POST", body: JSON.stringify({ action }) });
    await load();
  }

  if (!me) return null;
  return (
    <>
      <div className="topbar"><h1>Profile</h1></div>
      {error ? <p className="panel error">{error}</p> : null}
      {profile ? (
        <div className="panel">
          <div className="row">
            <Avatar
              name={profile.displayName}
              color={profile.avatarColor}
              src={profile.avatarUrl}
              size={72}
              className="avatar-lg"
            />
            <div>
              <h2 style={{ margin: 0 }}>{profile.displayName}</h2>
              <div className="muted">
                @{profile.handle}
                {locationLabel(profile.province) ? ` · ${locationLabel(profile.province)}` : ""}
              </div>
            </div>
          </div>
          <p>{profile.bio}</p>
          <p className="small muted">
            {profile.postCount} posts
            {profile.followers === null ? " · Follow lists hidden" : ` · ${profile.followers} followers · ${profile.following} following`}
          </p>
          {!profile.isSelf ? (
            <div className="row">
              <button className="primary" onClick={() => relate(profile.followStatus ? "unfollow" : "follow")}>
                {profile.followStatus === "pending" ? "Requested" : profile.followStatus ? "Following" : "Follow"}
              </button>
              <button className="ghost" onClick={() => relate(profile.muted ? "unmute" : "mute")}>{profile.muted ? "Unmute" : "Mute"}</button>
              <button className="danger" onClick={() => relate(profile.blocked ? "unblock" : "block")}>{profile.blocked ? "Unblock" : "Hard block"}</button>
              <button className="ghost" onClick={() => setReportOpen((v) => !v)}>Report</button>
            </div>
          ) : null}
          {reportOpen ? (
            <div className="stack" style={{ marginTop: 12 }}>
              <select className="field" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="doxxing">Doxxing / Personal Info Exposure</option>
                <option value="harassment">Targeted Harassment / Pile-on</option>
                <option value="threats">Threats / Violence</option>
                <option value="impersonation">Impersonation</option>
                <option value="spam">Spam / Bot</option>
              </select>
              <button
                className="primary"
                onClick={async () => {
                  await api("/api/reports", { method: "POST", body: JSON.stringify({ targetType: "profile", handle: profile.handle, category }) });
                  setReportOpen(false);
                }}
              >
                Submit profile report
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {profile && !profile.canView ? <div className="empty">This account is visible to approved followers only.</div> : null}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} onChange={(next) => setPosts((current) => current.map((item) => (item.id === next.id ? next : item)))} />
      ))}
    </>
  );
}
