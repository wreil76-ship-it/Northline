"use client";

import Link from "next/link";
import { FounderBadge } from "@/components/FounderBadge";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { useMe } from "@/components/AppFrame";
import { timeAgo } from "@/components/RichText";
import { api } from "@/lib/client";
import { NOTIFICATIONS_READ_EVENT, NOTIFICATIONS_CHANGED_EVENT, type Notification, type NotificationInbox } from "@/lib/notification-types";
import { REACTIONS } from "@/lib/reactions";

function detail(item: Notification) {
  switch (item.kind) {
    case "reaction":
      return item.reaction === "like" ? "liked your post"
        : `reacted to your post ${REACTIONS.find((r) => r.value === item.reaction)?.emoji ?? ""}`.trim();
    case "reply": return item.cabinName ? `replied in ${item.cabinName} Cabin` : "replied to your post";
    case "mention": return "tagged you in a post";
    case "boost": return "boosted your post";
    case "follower": return "followed you";
    case "radar": return "posted · On my radar";
  }
}

function Inbox() {
  const [data, setData] = useState<NotificationInbox | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [marking, setMarking] = useState(false);
  const [status, setStatus] = useState("");
  const activeFollows = useRef(new Set<string>());
  const [busyFollows, setBusyFollows] = useState<Set<string>>(new Set());
  const unread = data?.items.some((item) => item.unread) ?? false;

  useEffect(() => {
    const controller = new AbortController();
    void api<NotificationInbox>("/api/notifications?followers=1&radar=1", { signal: controller.signal, cache: "no-store" })
      .then((inbox) => { if (!controller.signal.aborted) setData(inbox); })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  // The shell already checks unread counts; refresh an open inbox only when
  // that count changes, without a second timer or marking anything read.
  useEffect(() => {
    const changed = () => setRevision(value => value + 1);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, changed);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, changed);
  }, []);

  function refresh() {
    setError("");
    setLoading(true);
    setRevision((value) => value + 1);
  }

  async function followActor(actor: NonNullable<Notification["actorProfile"]>) {
    if (actor.followStatus || activeFollows.current.has(actor.id)) return;
    activeFollows.current.add(actor.id);
    setBusyFollows(new Set(activeFollows.current));
    setError("");
    try {
      const result = await api<{ status: "accepted" | "pending" }>(`/api/users/${encodeURIComponent(actor.handle)}/relate`, {
        method: "POST", body: JSON.stringify({ action: "follow", notificationActorId: actor.id }),
      });
      setData((inbox) => inbox ? { ...inbox, items: inbox.items.map((item) => item.actorProfile?.id === actor.id
        ? { ...item, actorProfile: { ...item.actorProfile, followStatus: result.status } } : item) } : inbox);
      setStatus(result.status === "pending" ? `Follow request sent to @${actor.handle}.` : `Now following @${actor.handle}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      activeFollows.current.delete(actor.id);
      setBusyFollows(new Set(activeFollows.current));
    }
  }

  async function markRead() {
    if (!data?.through || marking || loading) return;
    setError("");
    setMarking(true);
    try {
      await api("/api/notifications?followers=1&radar=1", { method: "POST", body: JSON.stringify({ through: data.through }) });
      setData((inbox) => inbox ? { ...inbox, items: inbox.items.map((item) => ({ ...item, unread: false })) } : inbox);
      setStatus("Notifications marked as read.");
      window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setMarking(false);
    }
  }

  return (
    <>
      <div className="topbar spread">
        <h1>Notifications</h1>
        <div className="row">
          <button className="ghost" type="button" disabled={loading || marking || busyFollows.size > 0} onClick={refresh}>Refresh</button>
          <button className="ghost" type="button" disabled={!unread || loading || marking || busyFollows.size > 0} onClick={() => void markRead()}>
            Mark all as read
          </button>
        </div>
      </div>
      <p className="panel small muted">Recent likes, reactions, replies, tags, boosts, new followers and Radar posts. Messages have their own inbox.</p>
      <div className="sr-only" role="status">{status}</div>
      {error ? <p className="panel error" role="alert">{error}</p> : null}
      {loading && !data ? <p className="empty" role="status">Loading notifications…</p> : null}
      {!loading && !error && !data?.items.length ? <p className="empty">No notifications yet.</p> : null}
      {data?.items.length ? (
        <ul className="notifications-list" aria-label="Recent activity">
          {data.items.map((item) => {
            const handle = item.actorProfile && item.actorProfile.handle === item.handle && /^[a-z0-9._]{3,20}$/.test(item.actorProfile.handle) ? item.actorProfile.handle : null;
            const profilePath = handle ? `/u/${encodeURIComponent(handle)}` : null;
            const activityPath = item.kind === "follower" ? profilePath : item.postId ? `/p/${item.postId}` : null;
            const label = item.kind === "follower" ? `Open follower profile for @${handle}` : `Open conversation: ${detail(item)}`;
            const activity = <>
              <span>{detail(item)}</span>
              <span className="small muted"><time dateTime={item.createdAt}>{timeAgo(item.createdAt)}</time></span>
              {item.unread ? <span className="badge notification-unread">New</span> : null}
            </>;
            return (
            <li key={item.id} data-unread={item.unread}>
              <div className="notification-row">
                {profilePath ? (
                  <Link href={profilePath} prefetch={false}
                    className="notification-actor" aria-label={`Open profile for @${handle}`}>
                    <Avatar name={item.displayName} color={item.avatarColor} src={item.avatarUrl} />
                    <span><b>{item.displayName}</b> <FounderBadge earned={item.founderBadge} />
                      <span className="small muted">@{item.handle}</span></span>
                  </Link>
                ) : (
                  <div className="notification-actor">
                    <Avatar name={item.displayName} color={item.avatarColor} src={item.avatarUrl} />
                    <span><b>{item.displayName}</b> <FounderBadge earned={item.founderBadge} />
                      {item.handle ? <span className="small muted">@{item.handle}</span> : null}</span>
                  </div>
                )}
                {activityPath ? (
                  <Link className="notification-description" href={activityPath} prefetch={false} aria-label={label}>
                    {activity}
                  </Link>
                ) : (
                  <div className="notification-description">{activity}</div>
                )}
              </div>
              {profilePath && item.actorProfile && item.actorProfile.followStatus !== undefined ? (
                <div className="notification-follow-row">
                  {item.actorProfile.followStatus ? <span className="small muted" aria-label={`${item.actorProfile.followStatus === "pending" ? "Requested" : "Following"} @${handle}`}>
                    {item.actorProfile.followStatus === "pending" ? "Requested" : "Following"}
                  </span> : <button type="button" className="ghost" aria-label={`Follow @${handle}`} disabled={loading || marking || busyFollows.has(item.actorProfile.id)}
                    onClick={() => void followActor(item.actorProfile!)}>{busyFollows.has(item.actorProfile.id) ? "Following…" : "Follow"}</button>}
                </div>
              ) : null}
            </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}

export default function NotificationsPage() {
  const { me } = useMe();
  return me ? <Inbox key={me.id} /> : null;
}
