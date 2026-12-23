import type { SessionUser } from "./auth";
import { sql, sqlOne } from "./db";
import { blockedEitherWay, isFollowing } from "./social";
import { ageRestricted, publicAgeSql } from "./age-policy";

export type FollowDirection = "followers" | "following";
type ListOwner = { id: string; handle: string; display_name: string; founder_badge?: boolean; visibility: string; hide_follow_lists: boolean; suspended: boolean };
type ListedMember = { id: string; handle: string; display_name: string; founder_badge?: boolean; avatar_color: string; avatar_id: string | null };

export async function canViewFollowLists(viewer: SessionUser, owner: ListOwner): Promise<boolean> {
  if (ageRestricted(viewer) || owner.suspended || await blockedEitherWay(viewer.id, owner.id)) return false;
  if (viewer.id === owner.id) return true;
  if (!await sqlOne("select 1 from users u where id=$1 and " + publicAgeSql("u"), [owner.id])) return false;
  if (owner.hide_follow_lists) return false;
  return owner.visibility === "public" || await isFollowing(viewer.id, owner.id);
}

function visibleFollowRows(direction: FollowDirection) {
  const [ownerColumn, personColumn] = direction === "followers" ? ["followee_id", "follower_id"] : ["follower_id", "followee_id"];
  return `
    from follows f
    join users person on person.id = f.${personColumn}
    where f.${ownerColumn} = $1 and f.status = 'accepted' and not person.suspended and ${publicAgeSql("person")}
      and not exists (
        select 1 from blocks b where (b.blocker_id = $2 and b.blocked_id = person.id)
          or (b.blocker_id = person.id and b.blocked_id = $2)
      )
      and ($1 = $2 or person.id = $2 or (
        not person.hide_follow_lists and (person.visibility = 'public' or exists (
          select 1 from follows access
          where access.follower_id = $2 and access.followee_id = person.id and access.status = 'accepted'
        ))
      ))`;
}

export async function followCounts(ownerId: string, viewerId: string) {
  const row = await sqlOne<{ followers: string; following: string }>(
    `select (select count(*) ${visibleFollowRows("followers")})::text as followers,
            (select count(*) ${visibleFollowRows("following")})::text as following`,
    [ownerId, viewerId],
  );
  return { followers: Number(row?.followers ?? 0), following: Number(row?.following ?? 0) };
}

export const FOLLOW_PAGE_SIZE = 24;
export const MAX_FOLLOW_PAGES = 1000;

export async function followList(viewer: SessionUser, handle: string, direction: FollowDirection, page: number) {
  const owner = await sqlOne<ListOwner>(
    "select id, handle, display_name, founder_badge, visibility, hide_follow_lists, suspended from users where handle = $1", [handle],
  );
  if (!owner || !(await canViewFollowLists(viewer, owner))) return null;
  const rows = await sql<ListedMember>(
    `select person.id, person.handle, person.display_name, person.founder_badge, person.avatar_color, person.avatar_id
      ${visibleFollowRows(direction)}
      order by f.created_at desc, person.handle asc limit $3 offset $4`,
    [owner.id, viewer.id, FOLLOW_PAGE_SIZE + 1, (page - 1) * FOLLOW_PAGE_SIZE],
  );
  return { owner, members: rows.slice(0, FOLLOW_PAGE_SIZE), hasNext: rows.length > FOLLOW_PAGE_SIZE && page < MAX_FOLLOW_PAGES };
}
