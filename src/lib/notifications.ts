import { createHash } from "node:crypto";
import { avatarUrl } from "./avatar-url";
import { sql, sqlOne } from "./db";
import type { Notification, NotificationInbox } from "./notification-types";
import { publicAgeSql } from "./age-policy";
import { cabinRootReplyOwnerSql } from "./reply-notification";

function notBlockedOrMuted(id: string) {
  return `not exists (select 1 from blocks b where (b.blocker_id = $1 and b.blocked_id = ${id})
           or (b.blocker_id = ${id} and b.blocked_id = $1))
      and not exists (select 1 from mutes m where m.muter_id = $1 and m.muted_id = ${id})`;
}

function conversationVisible(author: string, post: string) {
  return `not ${author}.suspended and ${publicAgeSql(author)} and not ${post}.hidden and not ${post}.removed
    and (${author}.visibility = 'public' or ${author}.id = $1
         or exists (select 1 from follows f where f.follower_id = $1
              and f.followee_id = ${author}.id and f.status = 'accepted'))
    and ${notBlockedOrMuted(`${author}.id`)}
    and not exists (select 1 from muted_keywords k where k.user_id = $1
                    and position(lower(k.phrase) in lower(${post}.body)) > 0)`;
}

// Derive alerts from live activity so deleted posts, removed reactions, mutes,
// and follow approvals are reflected without copying post contents into an inbox.
const CANDIDATES = () => `
  with viewer as (select notifications_seen_at as seen_at,
    follower_notifications_seen_at as follower_seen_at, radar_notifications_seen_at as radar_seen_at, now() as through from users where id = $1),
  bounds as (
    select case when $2::boolean then greatest(seen_at, through - interval '30 days')
                else through - interval '30 days' end as since,
           case when $2::boolean then greatest(follower_seen_at, through - interval '30 days')
                else through - interval '30 days' end as follower_since,
           case when $2::boolean then greatest(radar_seen_at, through - interval '30 days')
                else through - interval '30 days' end as radar_since,
           through from viewer
  ),
  reply_events as (
    select 'reply'::text as kind, reply.author_id as actor_id, reply.id as post_id, reply.created_at, null::text as reaction
      from posts own join posts reply on reply.reply_to_id = own.id cross join bounds
      where own.author_id = $1 and reply.created_at > since and reply.created_at <= through
    union all
    select 'reply', reply.author_id, reply.id, reply.created_at, null
      from posts reply join posts parent on parent.id = reply.reply_to_id cross join bounds
      where reply.cabin_id is not null and parent.cabin_id = reply.cabin_id and parent.reply_to_id is not null
        and parent.author_id <> $1 and reply.author_id <> $1
        and reply.created_at > since and reply.created_at <= through
        and exists (select 1 from posts own_root where own_root.author_id = $1
          and own_root.cabin_id = reply.cabin_id and own_root.reply_to_id is null
          and not own_root.hidden and not own_root.removed)
        and (${cabinRootReplyOwnerSql("reply", "parent")}) = $1
  ),
  events as (
    select 'reaction'::text as kind, l.user_id as actor_id, l.post_id, l.created_at, l.reaction
      from posts own join likes l on l.post_id = own.id cross join bounds
      where own.author_id = $1 and l.created_at > since and l.created_at <= through
    union all
    select 'boost', b.user_id, b.post_id, b.created_at, null
      from posts own join boosts b on b.post_id = own.id cross join bounds
      where own.author_id = $1 and b.created_at > since and b.created_at <= through
    union all
    select kind, actor_id, post_id, created_at, reaction from reply_events
    union all
    select 'mention', p.author_id, p.id, p.created_at, null
      from mentions m join posts p on p.id = m.post_id cross join bounds
      where m.mentioned_user_id = $1 and p.created_at > since and p.created_at <= through
        and not exists (select 1 from reply_events r where r.post_id = p.id)
    union all
    select 'radar', p.author_id, p.id, p.created_at, null
      from follows f join posts p on p.author_id = f.followee_id cross join bounds
      where $4::boolean and f.follower_id = $1 and f.status = 'accepted'
        and f.radar_since is not null and p.reply_to_id is null
        and p.created_at > greatest(f.radar_since, bounds.radar_since) and p.created_at <= through
        and not exists (select 1 from mentions m where m.post_id = p.id and m.mentioned_user_id = $1)
  ),
  visible as (
    select e.kind, e.actor_id, e.post_id, e.created_at, e.reaction, null::uuid as alert_id,
           a.handle, a.display_name, a.founder_badge, a.avatar_color, a.avatar_id,
           case when e.kind = 'reply' then c.name else null end as cabin_name,
           (a.visibility = 'public' or exists (select 1 from follows f where f.follower_id = $1
              and f.followee_id = a.id and f.status = 'accepted')) as actor_profile_visible
    from events e join users a on a.id = e.actor_id
      join posts p on p.id = e.post_id join users u on u.id = p.author_id
      left join cabins c on c.id = p.cabin_id
    where e.actor_id <> $1 and not a.suspended and ${publicAgeSql("a")} and ${notBlockedOrMuted("a.id")}
      and ${conversationVisible("u", "p")}
      and (p.reply_to_id is null or (
        with recursive ancestors(id, reply_to_id, depth) as (
          select parent.id, parent.reply_to_id, 1 from posts parent where parent.id = p.reply_to_id
          union all
          select parent.id, parent.reply_to_id, x.depth + 1
            from ancestors x join posts parent on parent.id = x.reply_to_id where x.depth < 64
        )
        select bool_or(x.reply_to_id is null) and bool_and(${conversationVisible("au", "ap")})
          from ancestors x join posts ap on ap.id = x.id join users au on au.id = ap.author_id
      ))
    union all
    select 'follower'::text as kind, f.follower_id as actor_id, null::uuid as post_id, f.alerted_at as created_at, null as reaction, f.alert_id,
           a.handle, a.display_name, a.founder_badge, a.avatar_color, a.avatar_id,
           null::text as cabin_name,
           (a.visibility = 'public' or exists (select 1 from follows access where access.follower_id = $1
              and access.followee_id = a.id and access.status = 'accepted')) as actor_profile_visible
    from follows f join users a on a.id = f.follower_id cross join bounds
    where $3::boolean and f.followee_id = $1 and f.follower_id <> $1 and f.status = 'accepted'
      and f.alert_id is not null and f.alerted_at > follower_since and f.alerted_at <= through
      and not a.suspended and ${publicAgeSql("a")} and ${notBlockedOrMuted("a.id")}
  )`;

type Row = {
  kind: Notification["kind"] | null;
  actor_id: string;
  actor_profile_visible: boolean;
  follow_status: "accepted" | "pending" | null;
  post_id: string | null;
  alert_id: string | null;
  reaction: Notification["reaction"];
  handle: string;
  cabin_name: string | null;
  display_name: string;
  founder_badge: boolean;
  avatar_color: string;
  avatar_id: string | null;
  created_at: string;
  unread: boolean;
  through: string;
};

export async function notificationInbox(userId: string, includeFollowers = false, includeRadar = false): Promise<NotificationInbox> {
  const rows = await sql<Row>(`${CANDIDATES()}
    select v.*, (select f.status from follows f where f.follower_id = $1 and f.followee_id = v.actor_id) as follow_status,
           v.created_at > case when v.kind = 'follower' then viewer.follower_seen_at when v.kind = 'radar' then viewer.radar_seen_at else viewer.seen_at end as unread,
           to_char(viewer.through at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as through
    from viewer left join lateral (
      select * from visible order by created_at desc, kind, post_id, actor_id limit 50
    ) v on true`, [userId, false, includeFollowers, includeRadar]);
  return {
    through: rows[0]?.through ?? "",
    items: rows.flatMap((row): Notification[] => row.kind ? [{
      // Keep the activity item but do not leak a private actor reference in its key.
      id: row.alert_id ?? (row.actor_profile_visible ? `${row.kind}:${row.post_id}:${row.actor_id}` : createHash("sha256").update(`${row.kind}:${row.post_id}:${row.actor_id}`).digest("hex")),
      kind: row.kind,
      postId: row.post_id,
      ...(row.cabin_name ? { cabinName: row.cabin_name } : {}),
      reaction: row.reaction,
      handle: row.actor_profile_visible ? row.handle : "",
      displayName: row.actor_profile_visible ? row.display_name : "A member",
      founderBadge: row.actor_profile_visible && Boolean(row.founder_badge),
      avatarColor: row.actor_profile_visible ? row.avatar_color : "#777777",
      avatarUrl: row.actor_profile_visible ? avatarUrl(row.handle, row.avatar_id) : null,
      actorProfile: row.actor_profile_visible ? {
        id: row.actor_id, handle: row.handle, displayName: row.display_name,
        founderBadge: Boolean(row.founder_badge), avatarColor: row.avatar_color,
        avatarUrl: avatarUrl(row.handle, row.avatar_id), followStatus: row.follow_status,
      } : null,
      createdAt: new Date(row.created_at).toISOString(),
      unread: row.unread,
    }] : []),
  };
}

export async function notificationUnreadCount(userId: string, includeFollowers = false, includeRadar = false) {
  const row = await sqlOne<{ n: string }>(`${CANDIDATES()}
    select count(*)::text as n from (select 1 from visible limit 100) capped`, [userId, true, includeFollowers, includeRadar]);
  return Number(row?.n ?? 0);
}

export async function markNotificationsRead(userId: string, through: string, includeFollowers = false, includeRadar = false) {
  await sql(`update users set notifications_seen_at = greatest(notifications_seen_at, least(now(), $2::timestamptz)),
               follower_notifications_seen_at = case when $3::boolean
                 then greatest(follower_notifications_seen_at, least(now(), $2::timestamptz))
                 else follower_notifications_seen_at end,
               radar_notifications_seen_at = case when $4::boolean
                 then greatest(radar_notifications_seen_at, least(now(), $2::timestamptz))
                 else radar_notifications_seen_at end
             where id = $1`, [userId, through, includeFollowers, includeRadar]);
}
