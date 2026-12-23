import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne } from "@/lib/db";
import { error, json } from "@/lib/http";
import { blockedEitherWay, canViewAuthor, getPost, type FeedPost } from "@/lib/social";
import { normalizeHandle } from "@/lib/text";
import { canViewFollowLists, followCounts } from "@/lib/follow-lists";
import { avatarUrl } from "@/lib/avatar-url";
import { publicAgeSql } from "@/lib/age-policy";

export async function GET(request: Request, context: { params: Promise<{ handle: string }> }) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const viewer = session.user;
  const tab = new URL(request.url).searchParams.get("tab") ?? "posts";
  const filter = {
    posts: "p.reply_to_id is null",
    replies: "p.reply_to_id is not null",
    media: "(p.media_id is not null or p.giphy_id is not null or exists(select 1 from post_photos pp where pp.post_id=p.id))",
  };
  if (tab !== "posts" && tab !== "replies" && tab !== "media") return error("Unknown profile tab.", 400);
  const handle = normalizeHandle((await context.params).handle);
  const user = await sqlOne<{
    id: string;
    handle: string;
    display_name: string;
    founder_badge: boolean;
    bio: string;
    province: string | null;
    role: string;
    avatar_color: string;
    avatar_id: string | null;
    visibility: string;
    hide_follow_lists: boolean;
    created_at: string;
    suspended: boolean;
    pinned_post_id: string | null;
  }>(
    `select id, handle, display_name, founder_badge, bio, province, role, avatar_color, avatar_id, visibility, hide_follow_lists, created_at, suspended, pinned_post_id
     from users u where handle = $1 and (${publicAgeSql("u")} or id=$2)`,
    [handle, viewer.id],
  );
  if (!user || user.suspended) return error("Account not found.", 404);
  if (await blockedEitherWay(session.user.id, user.id)) return error("Account not found.", 404);

  const canView = await canViewAuthor(session.user, user.id, user.visibility);
  const following = await sqlOne(
    "select status, radar_since from follows where follower_id = $1 and followee_id = $2",
    [session.user.id, user.id],
  );
  const showLists = canView && await canViewFollowLists(viewer, user);
  const counts = showLists ? await followCounts(user.id, viewer.id) : null;
  const postCount = canView ? await sqlOne<{ n: string }>(
    "select count(*)::text as n from posts where author_id = $1 and removed = false and hidden = false and reply_to_id is null",
    [user.id],
  ) : null;
  const muted = await sqlOne("select 1 from mutes where muter_id = $1 and muted_id = $2", [session.user.id, user.id]);
  const blocked = await sqlOne("select 1 from blocks where blocker_id = $1 and blocked_id = $2", [
    session.user.id,
    user.id,
  ]);

  const posts: FeedPost[] = [];
  if (canView) {
    const rows = await sql<{ id: string }>(
      `select p.id from posts p
       where p.author_id = $1 and p.removed = false and p.hidden = false and ${filter[tab]}
       order by case when p.id = $2::uuid then 0 else 1 end, p.created_at desc, p.id desc limit 40`,
      [user.id, tab === "posts" ? user.pinned_post_id : null],
    );
    const postCache = new Map<string, FeedPost | null>();
    async function visiblePost(id: string) {
      if (!postCache.has(id)) {
        const post = await getPost(viewer, id);
        postCache.set(id, post && !post.hidden && !post.removed ? post : null);
      }
      return postCache.get(id) ?? null;
    }
    for (const row of rows) {
      const post = await visiblePost(row.id);
      if (!post) continue;
      // A public reply must not surface a conversation that this viewer cannot read.
      let ancestorId = post.replyToId;
      const visited = new Set([post.id]);
      while (ancestorId && visited.size < 64 && !visited.has(ancestorId)) {
        visited.add(ancestorId);
        const ancestor = await visiblePost(ancestorId);
        if (!ancestor) break;
        ancestorId = ancestor.replyToId;
      }
      if (!ancestorId) posts.push(post);
    }
  }

  return json({
    profile: {
      id: user.id,
      handle: user.handle,
      displayName: user.display_name,
      founderBadge: Boolean(user.founder_badge),
      bio: user.bio,
      province: user.province,
      role: user.role,
      avatarColor: user.avatar_color,
      avatarId: user.avatar_id,
      avatarUrl: avatarUrl(user.handle, user.avatar_id),
      visibility: user.visibility,
      createdAt: user.created_at,
      followers: counts?.followers ?? null,
      following: counts?.following ?? null,
      postCount: postCount ? Number(postCount.n) : null,
      followStatus: (following as { status?: string } | null)?.status ?? null,
      radar: Boolean(canView && !muted && (following as { status?: string; radar_since?: string } | null)?.status === "accepted" && (following as { radar_since?: string } | null)?.radar_since),
      muted: Boolean(muted),
      blocked: Boolean(blocked),
      isSelf: user.id === session.user.id,
      canView,
      pinning: true,
      pinnedPostId: tab === "posts" && posts.some(post => post.id === user.pinned_post_id) ? user.pinned_post_id : null,
    },
    tab,
    posts,
  });
}
