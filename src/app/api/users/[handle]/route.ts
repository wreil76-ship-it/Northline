import { communityMediaActivitySql } from "@/lib/community-gifs";
import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne } from "@/lib/db";
import { error, json } from "@/lib/http";
import { blockedEitherWay, canViewAuthor, getPost, type FeedPost } from "@/lib/social";
import { normalizeHandle } from "@/lib/text";
import { canViewFollowLists, followCounts } from "@/lib/follow-lists";
import { avatarUrl } from "@/lib/avatar-url";
import { publicAgeSql } from "@/lib/age-policy";
import { cursorScope,decodeScrollCursor,encodeScrollCursor,CURSOR_REFRESH_ERROR } from "@/lib/scroll-cursor";

export async function GET(request: Request, context: { params: Promise<{ handle: string }> }) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const viewer = session.user;
  const params=new URL(request.url).searchParams;
  const tab = params.get("tab") ?? "posts";
  const filter = {
    posts: "p.reply_to_id is null",
    replies: "p.reply_to_id is not null",
    media: `(p.media_id is not null or p.giphy_id is not null or ${communityMediaActivitySql("$3")} or exists(select 1 from post_photos pp where pp.post_id=p.id))`,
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
    "select count(*)::text as n from posts where author_id = $1 and removed = false and hidden = false and not safety_quarantined and reply_to_id is null",
    [user.id],
  ) : null;
  const muted = await sqlOne("select 1 from mutes where muter_id = $1 and muted_id = $2", [session.user.id, user.id]);
  const blocked = await sqlOne("select 1 from blocks where blocker_id = $1 and blocked_id = $2", [
    session.user.id,
    user.id,
  ]);

  const posts: FeedPost[] = [];
  let nextCursor:string|null=null;
  let pinnedAtStart:string|null=tab==="posts"?user.pinned_post_id:null;
  if (canView) {
    const scope=cursorScope(session,["profile",user.id,tab]);
    const raw=params.get("cursor");
    const position=raw===null?null:decodeScrollCursor(scope,raw);
    if(raw!==null&&(!position||position.kind!==0||position.actor!==user.id||position.pin===undefined))return error(CURSOR_REFRESH_ERROR,400);
    if(position)pinnedAtStart=position.pin??null;

    // Filter the complete ancestor chain before LIMIT/lookahead: hidden or
    // unreadable ancestors never determine cursor availability. Match the
    // original visiblePost() rules, then still use that original check below.
    const rows = await sql<{ id: string; cursor_at:string }>(
      `select p.id,to_char(p.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at from posts p
       where p.author_id = $1 and p.removed = false and p.hidden = false and not p.safety_quarantined and ${filter[tab]}
       and ($5::timestamptz is null or (p.id is distinct from $2::uuid and (p.created_at,p.id)<($5::timestamptz,$6::uuid)))
       and exists(
         with recursive readable(id,parent_id,depth,visited) as (
           select p.id,p.reply_to_id,1,array[p.id]
           union all
           select parent.id,parent.reply_to_id,c.depth+1,c.visited||parent.id
           from readable c join posts parent on parent.id=c.parent_id
           join users au on au.id=parent.author_id
           where c.depth<64 and not(parent.id=any(c.visited))
             and not parent.hidden and not parent.removed and not parent.safety_quarantined
             and ($4::boolean or not au.suspended)
             and (parent.author_id=$3 or ${publicAgeSql("au")})
             and (au.visibility='public' or parent.author_id=$3 or $4::boolean
               or exists(select 1 from follows f where f.follower_id=$3 and f.followee_id=parent.author_id and f.status='accepted'))
             and not exists(select 1 from blocks b where
               (b.blocker_id=$3 and b.blocked_id=parent.author_id)
               or (b.blocker_id=parent.author_id and b.blocked_id=$3))
         )
         select 1 from readable where parent_id is null
       )
       order by case when p.id = $2::uuid then 0 else 1 end, p.created_at desc, p.id desc limit 41`,
      [user.id,pinnedAtStart,viewer.id,viewer.role==="moderator",position?.at??null,position?.id??null],
    );
    const postCache = new Map<string, FeedPost | null>();
    async function visiblePost(id: string) {
      if (!postCache.has(id)) {
        const post = await getPost(viewer, id);
        postCache.set(id, post && !post.hidden && !post.removed ? post : null);
      }
      return postCache.get(id) ?? null;
    }
    const visible:Array<{post:FeedPost;row:{id:string;cursor_at:string}}>=[];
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
      if (!ancestorId) visible.push({post,row});
    }
    const page=visible.slice(0,40);
    posts.push(...page.map(item=>item.post));
    // Only a still-readable lookahead can make a next page visible. If
    // eligibility changed concurrently, fail closed rather than disclose that
    // hidden candidates remain. Refresh can start a new view.
    const last=page[page.length-1]?.row;
    if(visible.length>40&&last)nextCursor=encodeScrollCursor(scope,{
      at:last.cursor_at,id:last.id,kind:0,actor:user.id,pin:pinnedAtStart
    });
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
      pinnedPostId: tab === "posts" && posts.some(post => post.id === pinnedAtStart) ? pinnedAtStart : null,
    },
    tab,
    posts,nextCursor,
  });
}
