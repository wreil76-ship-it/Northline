import { avatarUrl } from "./avatar-url";
import { sql, sqlOne } from "./db";
import type { DmPerson } from "./dm-types";
import { isValidHandle } from "./text";
import { adultContactSql } from "./age-policy";

type Peer = { id: string; handle: string; display_name: string; founder_badge: boolean; avatar_color: string; avatar_id: string | null };
export const dmHandle = (value: string) => value.trim().toLowerCase().replace(/^@/, "");
export const validDmId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

export function dmPerson(row: Peer): DmPerson {
  return { handle: row.handle, displayName: row.display_name, founderBadge: Boolean(row.founder_badge), avatarColor: row.avatar_color, avatarUrl: avatarUrl(row.handle, row.avatar_id) };
}

// Off applies to every new message, even in an existing conversation.
export const allowedToReceive = (viewer: string, peer: string) => `
  ${adultContactSql(peer)} and exists (select 1 from users age_sender where age_sender.id = ${viewer} and ${adultContactSql("age_sender")}) and (
  ${peer}.dm_policy = 'everyone' or (
    ${peer}.dm_policy = 'following' and exists (
      select 1 from follows f where f.follower_id = ${peer}.id and f.followee_id = ${viewer} and f.status = 'accepted'
    )
  )
) and not exists (
  select 1 from blocks b where (b.blocker_id = ${viewer} and b.blocked_id = ${peer}.id)
                            or (b.blocker_id = ${peer}.id and b.blocked_id = ${viewer})
)`;

export async function dmPeer(viewer: string, handle: string) {
  if (!isValidHandle(handle)) return null;
  return sqlOne<Peer & { can_send: boolean }>(
    `select u.id, u.handle, u.display_name, u.founder_badge, u.avatar_color, u.avatar_id,
            (${allowedToReceive("$1", "u")}) as can_send
       from users u where u.handle = $2 and u.id <> $1 and not u.suspended and ${adultContactSql("u")}
       and (u.visibility = 'public'
         or exists (select 1 from follows f where f.follower_id = $1 and f.followee_id = u.id and f.status = 'accepted')
         or exists (select 1 from direct_messages d where not d.safety_quarantined and ((d.sender_id = $1 and d.recipient_id = u.id) or (d.recipient_id = $1 and d.sender_id = u.id)))
         or (${allowedToReceive("$1", "u")}))`,
    [viewer, handle],
  );
}

const noDmBlock = (peer: string) => `not exists (
  select 1 from blocks b
  where (b.blocker_id = $1 and b.blocked_id = ${peer})
     or (b.blocker_id = ${peer} and b.blocked_id = $1)
)`;

export async function dmUnreadCount(viewer: string) {
  const row = await sqlOne<{ total: number }>(
    `select count(distinct d.sender_id)::int as total
       from direct_messages d join users u on u.id = d.sender_id
      where d.recipient_id = $1 and d.unread and not d.safety_quarantined and not u.suspended and ${adultContactSql("u")} and ${noDmBlock("u.id")}`,
    [viewer],
  );
  return row?.total ?? 0;
}

export async function dmInbox(viewer: string) {
  const rows = await sql<Peer & { updated_at: string; unread: boolean }>(
    `with threads as (
       select peer_id, max(created_at) as updated_at from (
         select recipient_id as peer_id, created_at from direct_messages where sender_id = $1 and not safety_quarantined
         union all
         select sender_id as peer_id, created_at from direct_messages where recipient_id = $1 and not safety_quarantined
       ) x group by peer_id
     )
     select u.id, u.handle, u.display_name, u.founder_badge, u.avatar_color, u.avatar_id, t.updated_at,
            (${noDmBlock("u.id")} and exists (
              select 1 from direct_messages d where d.recipient_id = $1 and d.sender_id = u.id and d.unread and not d.safety_quarantined
            )) as unread
     from threads t join users u on u.id = t.peer_id
     where not u.suspended and ${adultContactSql("u")} order by t.updated_at desc, u.id limit 100`, [viewer],
  );
  return rows.map((row) => ({ ...dmPerson(row), updatedAt: row.updated_at, unread: row.unread }));
}
