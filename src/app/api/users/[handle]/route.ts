import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne } from "@/lib/db";
import { error, json } from "@/lib/http";
import { blockedEitherWay, canViewAuthor, getPost, type FeedPost } from "@/lib/social";
import { normalizeHandle } from "@/lib/text";
import { avatarUrl } from "@/lib/avatar-url";

export async function GET(request: Request, context: { params: Promise<{ handle: string }> }) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const viewer = session.user;
  const tab = new URL(request.url).searchParams.get("tab") ?? "posts";
  const filter = {
    posts: "p.reply_to_id is null",
    replies: "p.reply_to_id is not null",
    media: "(p.media_id is not null or p.giphy_id is not null)",
  };
  if (tab !== "posts" && tab !== "replies" && tab !== "media") return error("Unknown profile tab.", 400);
  const handle = normalizeHandle((await context.params).handle);
  const user = await sqlOne<{
    id: string;
    handle: string;
    display_name: string;
    bio: string;
    province: string | null;
    role: string;
    avatar_color: string;
    avatar_id: string | null;
    visibility: string;
    hide_follow_lists: boolean;
    created_at: string;
    suspended: boolean;
  }>(
    `select id, handle, display_name, bio, province, role, avatar_color, avatar_id, visibility, hide_follow_lists, created_at, suspended
     from users where handle = $1`,
    [handle],
  );
  if (!user || user.suspended) return error("Account not found.", 404);
  if (await blockedEitherWay(session.user.id, user.id)) return error("Account not found.", 404);

  const canView = await canViewAuthor(session.user, user.id, user.visibility);
  const following = await sqlOne(
    "select status from follows where follower_id = $1 and followee_id = $2",
    [session.user.id, user.id],
  );
  const counts = await sqlOne<{ followers: string; following: string; posts: string }>(
    `select
       (select count(*) from follows where followee_id = $1 and status = 'accepted')::text as followers,
       (select count(*) from follows where follower_id = $1 and status = 'accepted')::text as following,
       (select count(*) from posts where author_id = $1 and removed = false and hidden = false and reply_to_id is null)::text as posts`,
    [user.id],
  );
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
       order by p.created_at desc, p.id desc limit 40`,
      [user.id],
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

  const hideLists = user.hide_follow_lists && user.id !== session.user.id;
  return json({
    profile: {
      id: user.id,
      handle: user.handle,
      displayName: user.display_name,
      bio: user.bio,
      province: user.province,
      role: user.role,
      avatarColor: user.avatar_color,
      avatarId: user.avatar_id,
      avatarUrl: avatarUrl(user.handle, user.avatar_id),
      visibility: user.visibility,
      createdAt: user.created_at,
      followers: hideLists ? null : Number(counts?.followers ?? 0),
      following: hideLists ? null : Number(counts?.following ?? 0),
      postCount: canView ? Number(counts?.posts ?? 0) : null,
      followStatus: (following as { status?: string } | null)?.status ?? null,
      muted: Boolean(muted),
      blocked: Boolean(blocked),
      isSelf: user.id === session.user.id,
      canView,
    },
    tab,
    posts,
  });
}
