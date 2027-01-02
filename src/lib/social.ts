import {communityGifsEnabled,validCommunityGif,canAttachCommunityGif,recordAttachedCommunityReview,postCommunityGif,type PostCommunityGif} from "./community-gifs";
import {lockChildSafetyHoldGate} from "./child-safety-holds";
import type { ScrollPosition } from "./scroll-cursor";
import { sql, sqlOne, withTransaction } from "./db";
import {platformPostProblem} from "./platform-word-filter";
import { getCabin, isCabinId } from "./cabins";
import { canonicalMusicLink, reserveJukeboxSlot, type JukeboxSubmission } from "./jukebox";
import { mediaHeld, type MediaReviewStatus } from "./media-review";
import { CANADIAN_LOCATION_PATTERN } from "./canadian-feed";
import { publicAgeSql, adultContactSql } from "./age-policy";
import type { SessionUser } from "./auth";
import { extractHashtags, extractMentions } from "./text";
import {protectPublicLinks,publicLinkText,PUBLIC_LINK_WARNING} from "./public-link-privacy";
import { detectPii,effectivePublicPiiFlags } from "./pii";
import { MAX_POSTS } from "./limits";
import { isGiphyId } from "./giphy-id";
import { avatarUrl } from "./avatar-url";
import type { Reaction, ReactionCounts } from "./reactions";
import { NOTE_ELIGIBLE, normalizeContextSource, type PublicContextNote } from "./context-note-policy";

export type FeedPost = {
  id: string;
  body: string;
  createdAt: string;
  editedAt?: string | null;
  editUntil?: string | null;
  replyControl: string;
  cabinId: string | null;
  cabinName: string | null;
  province: string | null;
  hidden: boolean;
  removed: boolean;
  piiFlags: string[];
  contextNote: PublicContextNote | null;
  canSuggestNote: boolean;
  replyToId: string | null;
  quoteOfId: string | null;
  mediaId: string | null;
  photoIds?: string[];
  mediaKind: "video" | "image" | null;
  mediaReviewStatus?: "pending" | "rejected";
  giphyId: string | null;
    communityGif?:PostCommunityGif|null;
    communityMeme?:PostCommunityGif|null;
  metadataStripped: boolean;
  author: {
    id: string;
    handle: string;
    displayName: string;
    founderBadge: boolean;
    avatarColor: string;
    avatarId: string | null;
    avatarUrl: string | null;
    province: string | null;
    role: string;
    followStatus: "accepted" | "pending" | null;
  };
  likeCount: number;
  reaction: Reaction | null;
  reactionCounts: ReactionCounts;
  boostCount: number;
  replyCount: number;
  viewCount: number;
  liked: boolean;
  boosted: boolean;
  bookmarked: boolean;
  boostedBy: string | null;
  quote: null | {
    id: string;
    body: string;
    editedAt?: string | null;
    authorHandle: string;
    authorName: string;
    cabinId: string | null;
    cabinName: string | null;
    authorFounderBadge: boolean;
    authorAvatarColor: string;
    authorAvatarUrl: string | null;
    hidden: boolean;
    removed: boolean;
    unavailable: boolean;
    mediaId: string | null;
  photoIds?: string[];
    mediaKind: "video" | "image" | null;
    mediaReviewStatus?: "pending" | "rejected";
    giphyId: string | null;
    communityGif?:PostCommunityGif|null;
    communityMeme?:PostCommunityGif|null;
  };
};

type ExtraPhoto = { id: string; review_status: MediaReviewStatus };

type PostRow = {
  id: string;
  body: string;
  created_at: string;
  edited_at?: string | null;
  edit_until?: string | null;
  reply_control: string;
  cabin_id: string | null;
  cabin_name: string | null;
  province: string | null;
  hidden: boolean;
  removed: boolean;
  pii_flags: string[] | null;
  context_note_id: string | null;
  context_note_body: string | null;
  context_note_source: string | null;
  can_suggest_note: boolean;
  reply_to_id: string | null;
  quote_of_id: string | null;
  media_id: string | null;
  media_mime: string | null;
  media_review_status: MediaReviewStatus | null;
  giphy_id: string | null;
  community_gif_id?:string|null;
  quote_community_gif_id?:string|null;
  metadata_stripped: boolean | null;
  author_id: string;
  handle: string;
  display_name: string;
  founder_badge: boolean;
  avatar_color: string;
  avatar_id: string | null;
  author_province: string | null;
  role: string;
  like_count: string;
  reaction: Reaction | null;
  reaction_counts: ReactionCounts;
  boost_count: string;
  reply_count: string;
  view_count: string;
  boosted: boolean;
  bookmarked: boolean;
  quote_body: string | null;
  quote_edited_at?: string | null;
  quote_cabin_id: string | null;
  quote_cabin_name: string | null;
  quote_handle: string | null;
  quote_name: string | null;
  quote_founder_badge: boolean | null;
  quote_avatar_color: string | null;
  quote_avatar_id: string | null;
  quote_hidden: boolean | null;
  quote_removed: boolean | null;
  quote_author_id: string | null;
  quote_visibility: string | null;
  quote_suspended: boolean | null;
  quote_media_id: string | null;
  extra_photos?: ExtraPhoto[];
  quote_extra_photos?: ExtraPhoto[];
  quote_media_mime: string | null;
  quote_media_review_status: MediaReviewStatus | null;
  quote_giphy_id: string | null;
  author_suspended?: boolean;
  author_follow_status: "accepted" | "pending" | null;
};

const POST_SELECT = `
  p.id, p.body, p.created_at, p.edited_at,
  case when p.author_id=$1 and not p.hidden and not p.removed and p.created_at + interval '5 minutes' > clock_timestamp()
       then p.created_at + interval '5 minutes' else null end as edit_until, p.reply_control, p.cabin_id, (select name from cabins where id=p.cabin_id) as cabin_name, p.province, p.hidden, p.removed, p.pii_flags,
  context_note.id as context_note_id, context_note.body as context_note_body, context_note.source_url as context_note_source,
  (p.author_id <> $1 and ${NOTE_ELIGIBLE}) as can_suggest_note,
  p.reply_to_id, p.quote_of_id, m.id as media_id, m.mime as media_mime, m.review_status as media_review_status, p.giphy_id, p.community_gif_id, m.metadata_stripped,
  (select coalesce(jsonb_agg(jsonb_build_object('id', pm.id, 'review_status', pm.review_status) order by pp.position), '[]'::jsonb) from post_photos pp join media pm on pm.id=pp.media_id where pp.post_id=p.id and pm.owner_id=p.author_id and pm.mime='image/webp' and not pm.safety_quarantined) as extra_photos,
  u.id as author_id, u.handle, u.display_name, u.founder_badge, u.avatar_color, u.avatar_id, u.province as author_province, u.role,
  (select f.status from follows f where f.follower_id = $1 and f.followee_id = p.author_id) as author_follow_status,
  reaction_summary.total::text as like_count,
  reaction_summary.counts as reaction_counts,
  (select l.reaction from likes l where l.post_id = p.id and l.user_id = $1) as reaction,
  (select count(*) from boosts b where b.post_id = p.id)::text as boost_count,
  (select count(*) from posts r where r.reply_to_id = p.id and r.removed = false)::text as reply_count,
  (select count(*) from post_views v where v.post_id = p.id)::text as view_count,
  exists(select 1 from boosts b where b.post_id = p.id and b.user_id = $1) as boosted,
  exists(select 1 from bookmarks bm where bm.post_id = p.id and bm.user_id = $1) as bookmarked,
  qp.body as quote_body, qp.edited_at as quote_edited_at, qp.cabin_id as quote_cabin_id, (select name from cabins where id=qp.cabin_id) as quote_cabin_name, qu.handle as quote_handle, qu.display_name as quote_name, qu.founder_badge as quote_founder_badge,
  qu.avatar_color as quote_avatar_color, qu.avatar_id as quote_avatar_id,
  qp.hidden as quote_hidden, qp.removed as quote_removed, qm.id as quote_media_id, qm.mime as quote_media_mime, qm.review_status as quote_media_review_status, qp.giphy_id as quote_giphy_id,qp.community_gif_id as quote_community_gif_id,
  (select coalesce(jsonb_agg(jsonb_build_object('id', pm.id, 'review_status', pm.review_status) order by pp.position), '[]'::jsonb) from post_photos pp join media pm on pm.id=pp.media_id where pp.post_id=qp.id and pm.owner_id=qp.author_id and pm.mime='image/webp' and not pm.safety_quarantined) as quote_extra_photos,
  qp.author_id as quote_author_id, qu.visibility as quote_visibility, qu.suspended as quote_suspended
`;

const POST_JOINS = `
  from posts p
  join users u on u.id = p.author_id and not p.safety_quarantined
  left join lateral (
    select coalesce(sum(c.total), 0) as total,
           coalesce(jsonb_object_agg(c.reaction, c.total), '{}'::jsonb) as counts
    from (select l.reaction, count(*) as total
          from likes l where l.post_id = p.id group by l.reaction) c
  ) reaction_summary on true
  left join lateral (
    select n.id, n.body, n.source_url from context_notes n join users nc on nc.id = n.author_id
    where n.post_id = p.id and n.status = 'published' and ${NOTE_ELIGIBLE} and not nc.suspended and ${publicAgeSql("nc")}
      and not exists (select 1 from blocks b
         where (b.blocker_id = $1 and b.blocked_id = n.author_id) or (b.blocker_id = n.author_id and b.blocked_id = $1))
      and not exists (select 1 from mutes m where m.muter_id = $1 and m.muted_id = n.author_id)
      and not exists (select 1 from muted_keywords mk where mk.user_id = $1 and position(lower(mk.phrase) in lower(n.body)) > 0)
    limit 1
  ) context_note on true
  left join media m on m.id = p.media_id and not m.safety_quarantined
  left join posts qp on qp.id = p.quote_of_id and not qp.safety_quarantined
  left join users qu on qu.id = qp.author_id
  left join media qm on qm.id = qp.media_id and not qm.safety_quarantined
`;

export function mapPost(row: PostRow, boostedBy: string | null = null): FeedPost {
  const protectedSource=protectPublicLinks(row.context_note_source??"");
  const source=protectedSource.blocked?null:normalizeContextSource(protectedSource.text);
  return {
    id: row.id,
    body: row.removed ? "" : publicLinkText(row.body),
    createdAt: row.created_at,
    editedAt: row.removed || row.hidden ? null : row.edited_at ?? null,
    editUntil: row.edit_until ?? null,
    replyControl: row.reply_control,
    cabinId: row.removed ? null : row.cabin_id,
    cabinName: row.removed ? null : row.cabin_name,
    province: row.province,
    hidden: row.hidden,
    removed: row.removed,
    piiFlags: effectivePublicPiiFlags(row.pii_flags,row.body),
    contextNote: row.context_note_id && row.context_note_body && source
      ? { id: row.context_note_id, body: publicLinkText(row.context_note_body), sourceUrl: source.url, sourceDomain: source.domain }
      : null,
    canSuggestNote: row.can_suggest_note,
    replyToId: row.reply_to_id,
    quoteOfId: row.quote_of_id,
    mediaId: row.removed ? null : row.media_id,
    mediaKind: row.removed || !row.media_id ? null : row.media_mime === "video/mp4" ? "video" : "image",
    giphyId: row.removed || row.hidden ? null : row.giphy_id,
    metadataStripped: Boolean(row.metadata_stripped),
    author: {
      id: row.author_id,
      handle: row.handle,
      displayName: row.display_name,
      founderBadge: Boolean(row.founder_badge),
      avatarColor: row.avatar_color,
      avatarId: row.avatar_id,
      avatarUrl: avatarUrl(row.handle, row.avatar_id),
      province: row.author_province,
      role: row.role,
      followStatus: row.author_follow_status,
    },
    likeCount: Number(row.like_count),
    reaction: row.reaction,
    reactionCounts: row.reaction_counts,
    boostCount: Number(row.boost_count),
    replyCount: Number(row.reply_count),
    viewCount: Number(row.view_count),
    liked: row.reaction !== null,
    boosted: row.boosted,
    bookmarked: row.bookmarked,
    boostedBy,
    quote: row.quote_of_id
      ? {
          id: row.quote_of_id,
          body: row.quote_removed ? "" : publicLinkText(row.quote_body ?? ""),
          editedAt: row.quote_removed || row.quote_hidden ? null : row.quote_edited_at ?? null,
          authorHandle: row.quote_handle ?? "",
          authorName: row.quote_name ?? "",
          cabinId: row.quote_hidden || row.quote_removed ? null : row.quote_cabin_id,
          cabinName: row.quote_hidden || row.quote_removed ? null : row.quote_cabin_name,
          authorFounderBadge: Boolean(row.quote_founder_badge),
          authorAvatarColor: row.quote_avatar_color ?? "#3d4a5c",
          authorAvatarUrl: avatarUrl(row.quote_handle ?? "", row.quote_avatar_id),
          hidden: Boolean(row.quote_hidden),
          removed: Boolean(row.quote_removed),
          unavailable: false,
          mediaId: row.quote_removed ? null : row.quote_media_id,
          mediaKind: row.quote_removed || !row.quote_media_id ? null : row.quote_media_mime === "video/mp4" ? "video" : "image",
          giphyId: row.quote_removed || row.quote_hidden ? null : row.quote_giphy_id,
        }
      : null,
  };
}

const UNAVAILABLE_QUOTE = {
  body: "Quoted post unavailable.",
  editedAt: null,
  authorHandle: "",
  authorName: "",
  cabinId: null,
  cabinName: null,
  authorFounderBadge: false,
  authorAvatarColor: "#3d4a5c",
  authorAvatarUrl: null,
  hidden: true,
  removed: false,
  unavailable: true,
  mediaId: null,
  mediaKind: null,
  giphyId: null,
};

async function canViewQuote(viewer: SessionUser, row: PostRow): Promise<boolean> {
  if (!row.quote_of_id || !row.quote_author_id) return false;
  // A quote is a public-facing reference, not a moderation surface. Even
  // staff/owners who can inspect the source directly get the safe placeholder.
  if (row.quote_suspended || row.quote_removed || row.quote_hidden) return false;
  if (await blockedEitherWay(viewer.id, row.quote_author_id)) return false;
  return canViewAuthor(viewer, row.quote_author_id, row.quote_visibility ?? "approved");
}

export async function presentPost(
  viewer: SessionUser,
  row: PostRow,
  boostedBy: string | null = null,
): Promise<FeedPost> {
  const post = mapPost(row, boostedBy);
  if (post.mediaId && mediaHeld(row.media_review_status)) {
    post.mediaReviewStatus = row.media_review_status === "rejected" ? "rejected" : "pending";
    if (viewer.id !== row.author_id) { post.mediaId = null; post.mediaKind = null; post.metadataStripped = false; }
  }
  if (post.quote?.mediaId && mediaHeld(row.quote_media_review_status)) {
    post.quote.mediaReviewStatus = row.quote_media_review_status === "rejected" ? "rejected" : "pending";
    if (viewer.id !== row.quote_author_id) { post.quote.mediaId = null; post.quote.mediaKind = null; }
  }
  // Additional photos are individually filtered, using the same review gate as the legacy first attachment.
  if (row.extra_photos?.length && !post.hidden && !post.removed) {
    post.photoIds = [
      ...(post.mediaId && post.mediaKind === "image" ? [post.mediaId] : []),
      ...row.extra_photos.filter(photo => viewer.id === row.author_id || !mediaHeld(photo.review_status)).map(photo => photo.id),
    ];
  }
  if (post.quote && !(await canViewQuote(viewer, row))) {
    post.quote = { id: post.quote.id, ...UNAVAILABLE_QUOTE, mediaId: null };
  } else if (post.quote && row.quote_extra_photos?.length) {
    post.quote.photoIds = [
      ...(post.quote.mediaId && post.quote.mediaKind === "image" ? [post.quote.mediaId] : []),
      ...row.quote_extra_photos.filter(photo => viewer.id === row.quote_author_id || !mediaHeld(photo.review_status)).map(photo => photo.id),
    ];
  }
  // Preserve the legacy animated GIF field exactly. Older native clients
  // ignore the separate static field and cannot request its protected bytes.
  async function attachment(target:FeedPost|NonNullable<FeedPost["quote"]>,id:string){
    const asset=await postCommunityGif(viewer.id,id,target.id);
    if(!asset){target.communityGif=null;return;}
    const {assetKind,...view}=asset;
    if(assetKind==="meme"){target.communityGif=null;target.communityMeme={...view,kind:"meme"};}
    else target.communityGif=view;
  }
  if(!post.hidden&&!post.removed&&row.community_gif_id)await attachment(post,row.community_gif_id);
  if(post.quote&&!post.quote.unavailable&&!post.quote.hidden&&!post.quote.removed&&row.quote_community_gif_id)await attachment(post.quote,row.quote_community_gif_id);
  return post;
}

export async function presentPosts(
  viewer: SessionUser,
  rows: Array<PostRow & { boosted_by?: string | null }>,
): Promise<FeedPost[]> {
  const posts: FeedPost[] = [];
  for (const row of rows) {
    posts.push(await presentPost(viewer, row, row.boosted_by ?? null));
  }
  return posts;
}

export async function blockedEitherWay(a: string, b: string): Promise<boolean> {
  const row = await sqlOne(
    `select 1 from blocks
     where (blocker_id = $1 and blocked_id = $2) or (blocker_id = $2 and blocked_id = $1)`,
    [a, b],
  );
  return Boolean(row);
}

export async function isFollowing(followerId: string, followeeId: string): Promise<boolean> {
  const row = await sqlOne(
    "select 1 from follows where follower_id = $1 and followee_id = $2 and status = 'accepted'",
    [followerId, followeeId],
  );
  return Boolean(row);
}

export async function canViewAuthor(viewer: SessionUser | null, authorId: string, visibility: string): Promise<boolean> {
  if (viewer?.id !== authorId) {
    if (!await sqlOne("select 1 from users u where id=$1 and " + publicAgeSql("u"), [authorId])) return false;
  }
  if (visibility === "public") return true;
  if (!viewer) return false;
  if (viewer.id === authorId || viewer.role === "moderator") return true;
  return isFollowing(viewer.id, authorId);
}

function visibilitySql(viewerParam: string): string {
  return `(${publicAgeSql("u")} or p.author_id = ${viewerParam}) and (
    u.visibility = 'public'
    or p.author_id = ${viewerParam}
    or exists (
      select 1 from follows f
      where f.follower_id = ${viewerParam} and f.followee_id = p.author_id and f.status = 'accepted'
    )
  )`;
}

function suspendedSql(viewer: SessionUser): string {
  return viewer.role === "moderator" ? "" : "and u.suspended = false";
}

function safetySql(viewerParam: string): string {
  return `
    and not exists (
      select 1 from blocks b
      where (b.blocker_id = ${viewerParam} and b.blocked_id = p.author_id)
         or (b.blocker_id = p.author_id and b.blocked_id = ${viewerParam})
    )
    and not exists (
      select 1 from mutes mu
      where mu.muter_id = ${viewerParam} and mu.muted_id = p.author_id
    )
    and not exists (
      select 1 from muted_keywords mk
      where mk.user_id = ${viewerParam}
        and position(lower(mk.phrase) in lower(p.body)) > 0
    )
  `;
}

// Anonymous browsing and staff-only access to restricted posts never count.
export async function recordPostView(viewerId: string, postId: string): Promise<number | null> {
  const row = await sqlOne<{ total: string }>(
    `with eligible as (
       select p.id, p.author_id from posts p join users u on u.id = p.author_id
       where p.id = $2 and not p.removed and not p.hidden and not u.suspended
         and ${visibilitySql("$1")}
         ${safetySql("$1")}
     ), inserted as (
       insert into post_views (post_id, viewer_id)
       select id, $1 from eligible where author_id <> $1
       on conflict do nothing returning 1
     )
     select ((select count(*) from post_views v where v.post_id = eligible.id)
             + (select count(*) from inserted))::text as total from eligible`,
    [viewerId, postId],
  );
  return row ? Number(row.total) : null;
}

type ScrollRow=PostRow & {cursor_at:string;event_kind:0|1;event_actor:string;boosted_by?:string|null};
const exactUtc=(expression:string)=>`to_char(${expression} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
function rowPosition(row:ScrollRow):ScrollPosition {
  return {at:row.cursor_at,id:row.id,kind:row.event_kind,actor:row.event_actor};
}
async function scrollPage(viewer:SessionUser,rows:ScrollRow[],limit:number):Promise<{posts:FeedPost[];next:ScrollPosition|null}>{
  const page=rows.slice(0,limit);
  return {posts:await presentPosts(viewer,page),next:rows.length>limit&&page.length?rowPosition(page[page.length-1]):null};
}

type FeedOptions={viewer:SessionUser;tab:"latest"|"following";province:string|null;limit?:number;canadaOnly?:boolean};
export async function getFeedPage(opts:FeedOptions,position:ScrollPosition|null=null) {
  const limit = Math.max(1,Math.min(50,opts.limit??50));
  const province = opts.province && opts.province !== "ALL" ? opts.province : null;
  const canadaPattern = opts.canadaOnly ? CANADIAN_LOCATION_PATTERN : null;
  if (opts.tab === "following") {
    // Each followed person's boost is a distinct event, not a separate post.
    // Suppress the original event whenever an eligible same/newer boost exists,
    // consistently across pages rather than depending on the page boundary.
    const eligibleBooster=(boost:string,user:string)=>`
      ${boost}.user_id <> p.author_id
      and exists (select 1 from follows f where f.follower_id = $1 and f.followee_id = ${boost}.user_id and f.status = 'accepted')
      and not exists (select 1 from blocks bx where
        (bx.blocker_id = $1 and bx.blocked_id = ${boost}.user_id)
        or (bx.blocker_id = ${boost}.user_id and bx.blocked_id = $1))
      ${opts.viewer.role === "moderator" ? "" : `and ${user}.suspended = false`}
      and ${publicAgeSql(user)}`;
    const rows=await sql<ScrollRow>(
       `select feed.*, ${exactUtc("feed.sort_at")} as cursor_at from (
         select ${POST_SELECT}, null::text as boosted_by, p.created_at as sort_at,
            0::int as event_kind, p.author_id as event_actor
         ${POST_JOINS}
         where p.removed = false and p.hidden = false and p.reply_to_id is null and p.cabin_id is null
           and (
             p.author_id = $1
             or exists (select 1 from follows f where f.follower_id = $1 and f.followee_id = p.author_id and f.status = 'accepted')
           )
           and ($2::text is null or lower(p.province) = lower($2))
           and ($4::text is null or p.province ~* $4)
           and ${visibilitySql("$1")}
           ${suspendedSql(opts.viewer)}
           ${safetySql("$1")}
           and not exists(select 1 from boosts bl join users bul on bul.id=bl.user_id
             where bl.post_id=p.id and bl.created_at>=p.created_at and ${eligibleBooster("bl","bul")})
         union all
         select ${POST_SELECT}, bu.handle as boosted_by, b.created_at as sort_at,
            1::int as event_kind,b.user_id as event_actor
         ${POST_JOINS}
         join boosts b on b.post_id = p.id
         join users bu on bu.id = b.user_id
         where p.removed = false and p.hidden = false and p.reply_to_id is null and p.cabin_id is null
           and ($2::text is null or lower(p.province) = lower($2))
           and ($4::text is null or p.province ~* $4)
           and ${visibilitySql("$1")}
           ${suspendedSql(opts.viewer)}
           ${safetySql("$1")}
           and ${eligibleBooster("b","bu")}
       ) feed
       where ($5::timestamptz is null or (sort_at,id,event_kind,event_actor)<($5::timestamptz,$6::uuid,$7::int,$8::uuid))
       order by sort_at desc,id desc,event_kind desc,event_actor desc
       limit $3`,
       [opts.viewer.id,province,limit+1,canadaPattern,position?.at??null,position?.id??null,position?.kind??null,position?.actor??null],
    );
    return scrollPage(opts.viewer,rows,limit);
  }
  const rows=await sql<ScrollRow>(
    `select ${POST_SELECT}, ${exactUtc("p.created_at")} as cursor_at,0::int as event_kind,p.author_id as event_actor
     ${POST_JOINS}
     where p.removed = false and p.hidden = false and p.reply_to_id is null and p.cabin_id is null
       and ($2::text is null or lower(p.province) = lower($2))
       and ($4::text is null or p.province ~* $4)
       and ${visibilitySql("$1")}
       ${suspendedSql(opts.viewer)}
       ${safetySql("$1")}
       and ($5::timestamptz is null or (p.created_at,p.id)<($5::timestamptz,$6::uuid))
     order by p.created_at desc,p.id desc
     limit $3`,
    [opts.viewer.id,province,limit+1,canadaPattern,position?.at??null,position?.id??null],
  );
  return scrollPage(opts.viewer,rows,limit);
}

export async function getFeed(opts:FeedOptions):Promise<FeedPost[]> {
  return (await getFeedPage(opts)).posts;
}

// Cabins are public to signed-in members, but do not override any existing
// account visibility, age eligibility, blocking, muting or moderation rules.
export async function getCabinFeedPage(viewer:SessionUser,cabinId:string,position:ScrollPosition|null=null){
  const rows=await sql<ScrollRow>(
    `select ${POST_SELECT}, ${exactUtc("p.created_at")} as cursor_at,0::int as event_kind,p.author_id as event_actor
     ${POST_JOINS}
     where p.cabin_id=$2 and p.reply_to_id is null
       and not p.removed and not p.hidden and not u.suspended
       and ${visibilitySql("$1")}
       ${safetySql("$1")}
       and ($3::timestamptz is null or (p.created_at,p.id)<($3::timestamptz,$4::uuid))
     order by p.created_at desc,p.id desc limit 51`,
    [viewer.id,cabinId,position?.at??null,position?.id??null],
  );
  return scrollPage(viewer,rows,50);
}
export async function getCabinFeed(viewer:SessionUser,cabinId:string):Promise<FeedPost[]> {
  return (await getCabinFeedPage(viewer,cabinId)).posts;
}

export type JukeboxTrack = { title:string;artist:string;link:string;provider:string;startsAt:string;endsAt:string;post:FeedPost };
export async function getJukeboxTracks(viewer:SessionUser):Promise<JukeboxTrack[]> {
  const rows=await sql<PostRow & { track_title:string;track_artist:string;track_link:string;track_provider:string;starts_at:string;ends_at:string }>(
    `select ${POST_SELECT},j.title as track_title,j.artist as track_artist,j.link as track_link,j.provider as track_provider,j.starts_at,j.ends_at
     ${POST_JOINS} join jukebox_tracks j on j.post_id=p.id
     where j.ends_at>now()-interval '1 hour' and p.cabin_id='music'
       and not p.hidden and not p.removed and not u.suspended
       and ${visibilitySql("$1")} ${safetySql("$1")}
     order by j.starts_at limit 64`,[viewer.id]);
  const safe=rows.flatMap(row=>{
    const safeLink=protectPublicLinks(row.track_link);
    const track=safeLink.blocked?null:canonicalMusicLink(safeLink.text);
    return track?[{row,track}]:[];
  });
  return Promise.all(safe.map(async ({row,track})=>({title:publicLinkText(row.track_title),artist:publicLinkText(row.track_artist),link:track.link,provider:track.provider,startsAt:row.starts_at,endsAt:row.ends_at,post:await presentPost(viewer,row)})));
}

export async function getPost(viewer: SessionUser, postId: string): Promise<FeedPost | null> {
  const row = await sqlOne<PostRow & { visibility: string; author_suspended: boolean }>(
    `select ${POST_SELECT}, u.visibility, u.suspended as author_suspended
     ${POST_JOINS}
     where p.id = $2`,
    [viewer.id, postId],
  );
  if (!row) return null;
  if (row.author_suspended && viewer.role !== "moderator") return null;
  if (row.removed && viewer.role !== "moderator" && row.author_id !== viewer.id) return null;
  if (row.hidden && viewer.role !== "moderator" && row.author_id !== viewer.id) return null;
  if (await blockedEitherWay(viewer.id, row.author_id)) return null;
  if (!(await canViewAuthor(viewer, row.author_id, row.visibility))) return null;
  return presentPost(viewer, row);
}

export async function canViewPost(viewer: SessionUser, postId: string): Promise<boolean> {
  return Boolean(await getPost(viewer, postId));
}

export async function getThread(viewer: SessionUser, postId: string): Promise<{ post: FeedPost; parent: FeedPost | null; replies: FeedPost[] } | null> {
  const post = await getPost(viewer, postId);
  if (!post) return null;
  // A reply may be opened from an alert, profile or direct link. Show the
  // parent only when it passes the normal feed visibility and safety rules.
  const parentRow = post.replyToId ? await sqlOne<PostRow>(
    `select ${POST_SELECT}
     ${POST_JOINS}
     where p.id = $2 and not p.removed and not p.hidden and not u.suspended
       and ${visibilitySql("$1")}
       ${safetySql("$1")}`,
    [viewer.id, post.replyToId],
  ) : null;
  const parent = parentRow ? await presentPost(viewer, parentRow) : null;
  const rows = await sql<PostRow>(
    `select ${POST_SELECT}
     ${POST_JOINS}
     where p.reply_to_id = $2 and p.removed = false
       and (p.hidden = false or p.author_id = $1 or $3)
       and ${visibilitySql("$1")}
       ${suspendedSql(viewer)}
       ${safetySql("$1")}
     order by p.created_at asc
     limit 100`,
    [viewer.id, postId, viewer.role === "moderator"],
  );
  return { post, parent, replies: await presentPosts(viewer, rows) };
}

export async function createPost(opts: {
  author: SessionUser;
  body: string;
  replyToId?: string | null;
  quoteOfId?: string | null;
  replyControl: "everyone" | "following" | "mentioned";
  mediaId?: string | null;
  photoIds?: unknown;
  cabinId?: unknown;
  jukebox?: JukeboxSubmission;
  giphyId?: unknown;
  communityGifId?:unknown;
  communityMemeId?:unknown;
  confirmPii?: boolean;
}): Promise<{ post?: FeedPost; error?: string; piiFlags?: string[]; status: number }> {
  const protectedBody=protectPublicLinks(opts.body);
  if(protectedBody.blocked)return {error:PUBLIC_LINK_WARNING,status:422};
  const body=protectedBody.text;
  let cabinId: string | null = null;
  if (opts.cabinId != null) {
    if (!isCabinId(opts.cabinId) || opts.replyToId) return {error:"Choose a valid Cabin for a new post.",status:400};
    const cabin = await getCabin(opts.author.id, opts.cabinId);
    if (!cabin) return {error:"Cabin not found.",status:404};
    if (!cabin.joined) return {error:"Join this Cabin before posting.",status:403};
    cabinId = cabin.id;
  }
  const ids = opts.photoIds;
  const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  if (ids != null && (!Array.isArray(ids) || ids.length < 1 || ids.length > 4 ||
      ids.some(id => typeof id !== "string" || !idPattern.test(id)) ||
      new Set(ids.map(id => id.toLowerCase())).size !== ids.length || opts.mediaId != null || opts.giphyId != null)) {
    return { error: "Choose up to four photos, or one video or GIF.", status: 400 };
  }
  const photos = (ids ?? []) as string[];
  const primaryId = photos[0] ?? opts.mediaId ?? null;
  if (opts.giphyId != null && (!isGiphyId(opts.giphyId) || opts.mediaId)) {
    return { error: "Choose one GIF or upload one photo or video.", status: 400 };
  }
  const communityId=opts.communityMemeId??opts.communityGifId,communityKind=opts.communityMemeId!=null?"meme":"gif";
  if((opts.communityMemeId!=null&&opts.communityGifId!=null)||(communityId!=null&&(!communityGifsEnabled()||!validCommunityGif(communityId)||primaryId||opts.giphyId!=null||opts.jukebox)))return {error:"Choose one available GIF, photo or video.",status:400};
  if (opts.giphyId && !process.env.GIPHY_WEB_KEY?.trim()) {
    return { error: "GIF search is unavailable right now.", status: 503 };
  }
  if (!body && !primaryId && !opts.giphyId && !communityId && !opts.quoteOfId) {
    return { error: "Write something before posting.", status: 400 };
  }
  if (body.length > 2000) return { error: "Posts can be up to 2,000 characters.", status: 400 };

  const piiFlags = detectPii(body);
  if (piiFlags.length > 0 && !opts.confirmPii) {
    return {
      error: "This post may contain personal information. Confirm before publishing.",
      piiFlags,
      status: 409,
    };
  }


  if (opts.replyToId) {
    const parentPost = await getPost(opts.author, opts.replyToId);
    if (!parentPost || parentPost.removed) return { error: "That post is no longer available.", status: 404 };
    cabinId = parentPost.cabinId;
    if (await blockedEitherWay(opts.author.id, parentPost.author.id)) {
      return { error: "You cannot reply to this post.", status: 403 };
    }
    const allowed = await canReply(opts.author, {
      author_id: parentPost.author.id,
      reply_control: parentPost.replyControl,
      body: parentPost.body,
    });
    if (!allowed) return { error: "The author limited who can reply.", status: 403 };
  }

  if (opts.quoteOfId) {
    const quoted = await getPost(opts.author, opts.quoteOfId);
    if (!quoted || quoted.hidden || quoted.removed ||
        !(await sqlOne("select 1 from users where id = $1 and not suspended", [quoted.author.id]))) {
      return { error: "That post cannot be quoted.", status: 404 };
    }
  }

  const mentionHandles = extractMentions(body);
  for (const handle of mentionHandles) {
    const mentioned = await sqlOne<{ id: string; mention_policy: string }>(
      `select id, mention_policy from users u where handle = $1 and suspended = false and ${publicAgeSql("u")}`,
      [handle],
    );
    if (!mentioned) continue;
    if (await blockedEitherWay(opts.author.id, mentioned.id)) {
      return { error: `You cannot mention @${handle}.`, status: 403 };
    }
    if (mentioned.id !== opts.author.id) {
      if (mentioned.mention_policy === "following" && !(await isFollowing(mentioned.id, opts.author.id))) {
        return { error: `@${handle} only accepts mentions from people they follow.`, status: 403 };
      }
      if (mentioned.mention_policy === "mentioned") {
        return { error: `@${handle} has limited who can mention them.`, status: 403 };
      }
    }
  }

  const postCount = await sqlOne<{ n: string }>("select count(*)::text as n from posts");
  if (Number(postCount?.n ?? 0) >= MAX_POSTS) {
    return { error: "The square is at its post storage limit. Try again later.", status: 507 };
  }

  const inserted = await withTransaction(async query => {
    const wordProblem=await platformPostProblem(query,body);
    if(wordProblem)return {id:null,wordProblem};
    if(validCommunityGif(communityId)){
      await lockChildSafetyHoldGate(query);
      if(!await canAttachCommunityGif(query,opts.author.id,communityId,communityKind))return null;
    }
    for(const ref of [...new Set([opts.replyToId,opts.quoteOfId].filter((id):id is string=>Boolean(id)))].sort()){
      const [target]=await query("select id from posts where id=$1 and not safety_quarantined and not hidden and not removed for update",[ref]);
      if(!target)return {id:null,targetUnavailable:true};
    }
    if (cabinId && !opts.replyToId) {
      const [membership] = await query("select 1 from cabin_members where cabin_id=$1 and user_id=$2 for key share",[cabinId,opts.author.id]);
      if (!membership) return {id:null};
    }
    const reservation = opts.jukebox ? await reserveJukeboxSlot(query,opts.author.id,opts.jukebox) : null;
    if(reservation?.error)return{id:null,queueError:reservation.error};
    const allIds = photos.length ? photos : primaryId ? [primaryId] : [];
    for (const id of [...allIds].sort()) {
      if (!idPattern.test(id)) return null;
      const [media] = await query<{owner_id: string; mime: string}>("select owner_id, mime from media where id=$1 and not safety_quarantined and not community_gif and not podcast_audio for update", [id]);
      if (!media || media.owner_id !== opts.author.id || (photos.length && media.mime !== "image/webp")) return null;
      if ((await query("select 1 from users where avatar_id=$1", [id])).length) return null;
    }
    const [post] = await query<{ id: string }>(
    `insert into posts (author_id, body, reply_to_id, quote_of_id, reply_control, province, media_id, pii_flags, giphy_id, cabin_id,community_gif_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,$11)
     returning id`,
    [
      opts.author.id,
      body,
      opts.replyToId ?? null,
      opts.quoteOfId ?? null,
      opts.replyControl,
      opts.author.province,
      primaryId,
      piiFlags,
      opts.giphyId ?? null,
      cabinId,
      communityId??null,
    ],
    );
    if (!post) throw new Error("Could not save post");
    if(validCommunityGif(communityId)) await recordAttachedCommunityReview(query,opts.author.id,communityId,communityKind);
    if(opts.jukebox&&reservation?.slot) {
      const j=opts.jukebox,s=reservation.slot;
      await query("insert into jukebox_tracks(post_id,member_id,title,artist,link,track_key,name_key,provider,starts_at,ends_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        [post.id,opts.author.id,j.title,j.artist,j.link,j.trackKey,j.nameKey,j.provider,s.startsAt,s.endsAt]);
    }
    for (let i=1; i<photos.length; i++) {
      await query("insert into post_photos(post_id, media_id, position) values($1,$2,$3)", [post.id, photos[i], i+1]);
    }
    return post;
  });
  if (!inserted) return { error: "Attachment not found.", status: 400 };
  if ("wordProblem" in inserted && inserted.wordProblem) return inserted.wordProblem;
  if ("targetUnavailable" in inserted) return {error:"That post is no longer available.",status:404};
  if (!inserted.id) return { error: "queueError" in inserted && inserted.queueError ? inserted.queueError : "Join this Cabin before posting.", status: "queueError" in inserted && inserted.queueError ? 409 : 403 };

  for (const tag of extractHashtags(body)) {
    await sql("insert into hashtags (tag) values ($1) on conflict do nothing", [tag]);
    await sql("insert into post_hashtags (post_id, tag) values ($1, $2) on conflict do nothing", [inserted.id, tag]);
  }
  for (const handle of mentionHandles) {
    const mentioned = await sqlOne<{ id: string }>(`select id from users u where handle = $1 and ${publicAgeSql("u")}`, [handle]);
    if (mentioned) {
      await sql("insert into mentions (post_id, mentioned_user_id) values ($1, $2) on conflict do nothing", [
        inserted.id,
        mentioned.id,
      ]);
    }
  }

  const post = await getPost(opts.author, inserted.id);
  return { post: post ?? undefined, status: 201 };
}

async function canReply(
  author: SessionUser,
  parent: { author_id: string; reply_control: string; body: string },
): Promise<boolean> {
  if (author.id === parent.author_id || author.role === "moderator") return true;
  if (parent.reply_control === "everyone") return true;
  if (parent.reply_control === "following") return isFollowing(parent.author_id, author.id);
  const mentions = extractMentions(parent.body);
  return mentions.includes(author.handle);
}

export async function setPostReaction(userId: string, postId: string, reaction: Reaction | null): Promise<void> {
  if (reaction === null) {
    await sql("delete from likes where user_id = $1 and post_id = $2", [userId, postId]);
    return;
  }
  await sql(
    `insert into likes (user_id, post_id, reaction) values ($1, $2, $3)
     on conflict (user_id, post_id) do update set reaction = excluded.reaction
     where likes.reaction is distinct from excluded.reaction`,
    [userId, postId, reaction],
  );
}

export async function toggleRelation(
  table: "likes" | "boosts" | "bookmarks",
  userId: string,
  postId: string,
): Promise<boolean> {
  const existing = await sqlOne(`select 1 from ${table} where user_id = $1 and post_id = $2`, [userId, postId]);
  if (existing) {
    await sql(`delete from ${table} where user_id = $1 and post_id = $2`, [userId, postId]);
    return false;
  }
  await sql(`insert into ${table} (user_id, post_id) values ($1, $2)`, [userId, postId]);
  return true;
}

export async function searchAll(viewer: SessionUser, query: string) {
  const q = `%${query.toLowerCase()}%`;
  const people = await sql<{
    id: string;
    handle: string;
    display_name: string;
    founder_badge: boolean;
    bio: string;
    province: string | null;
    avatar_color: string;
    avatar_id: string | null;
  }>(
    `select u.id, u.handle, u.display_name, u.founder_badge, u.bio, u.province, u.avatar_color, u.avatar_id
     from users u
     where u.suspended = false and ${publicAgeSql("u")}
       and u.search_indexable = true
       and (lower(u.handle) like $2 or lower(u.display_name) like $2 or lower(u.bio) like $2)
       and not exists (
         select 1 from blocks b
         where (b.blocker_id = $1 and b.blocked_id = u.id) or (b.blocker_id = u.id and b.blocked_id = $1)
       )
     order by u.handle
     limit 12`,
    [viewer.id, q],
  );
  const posts = await sql<PostRow>(
    `select ${POST_SELECT}
     ${POST_JOINS}
     where p.removed = false and p.hidden = false
       and u.search_indexable = true
       and lower(p.body) like $2
       and ${visibilitySql("$1")}
       ${suspendedSql(viewer)}
       ${safetySql("$1")}
     order by p.created_at desc
     limit 30`,
    [viewer.id, q],
  );
  return {
    people: people.map((p) => ({
      id: p.id,
      handle: p.handle,
      displayName: p.display_name,
      founderBadge: Boolean(p.founder_badge),
      bio: p.bio,
      province: p.province,
      avatarColor: p.avatar_color,
      avatarId: p.avatar_id,
      avatarUrl: avatarUrl(p.handle, p.avatar_id),
    })),
    // Do not let searches confirm a member was associated with redacted share
    // tokens or tracking data retained privately in legacy post records.
    posts: (await presentPosts(viewer,posts)).filter((post,index)=>
      post.body===posts[index].body||post.body.toLowerCase().includes(query.toLowerCase())),
  };
}

// Discovery never uses the privileged moderator view or private/approved-only
// content. A post and its current author must both have a self-shared Canadian
// location; removing that location immediately removes the author from discovery.
function canadianDiscoverySql() {
  return `
    and p.removed = false and p.hidden = false and not u.suspended
    and p.reply_to_id is null and p.quote_of_id is null and p.cabin_id is null
    and coalesce(cardinality(p.pii_flags), 0) = 0
    and p.created_at > now() - interval '7 days'
    and u.created_at <= now() - interval '24 hours'
    and u.visibility = 'public' and u.search_indexable = true and ${adultContactSql("u")}
    and p.province ~* $2 and u.province ~* $2
    ${safetySql("$1")}
    and not exists (
      select 1 from muted_keywords mk where mk.user_id = $1
        and (position(lower(mk.phrase) in lower(u.display_name)) > 0
          or position(lower(mk.phrase) in lower(u.handle)) > 0)
    )
  `;
}

export async function trending(viewer: SessionUser) {
  return sql<{ tag: string; uses: string }>(
    `select ph.tag, count(distinct p.author_id)::text as uses
     from post_hashtags ph
     join posts p on p.id = ph.post_id
     join users u on u.id = p.author_id
     where true ${canadianDiscoverySql()}
     group by ph.tag
     having count(distinct p.author_id) >= 3
     order by count(distinct p.author_id) desc, ph.tag
     limit 8`,
    [viewer.id, CANADIAN_LOCATION_PATTERN],
  );
}

export async function canadianDiscovery(viewer: SessionUser) {
  const tags = await trending(viewer);
  const people = await sql<{ id: string; handle: string; display_name: string; founder_badge: boolean; avatar_color: string; avatar_id: string | null }>(
    `select u.id, u.handle, u.display_name, u.founder_badge, u.avatar_color, u.avatar_id
     from users u
     where u.id <> $1
       and not exists (select 1 from follows f where f.follower_id = $1 and f.followee_id = u.id)
       and exists (select 1 from posts p where p.author_id = u.id ${canadianDiscoverySql()})
     order by md5(u.id::text || current_date::text || $1::text), u.handle
     limit 6`,
    [viewer.id, CANADIAN_LOCATION_PATTERN],
  );
  return {
    tags: tags.map(({ tag }) => ({ tag })),
    people: people.map((p) => ({
      id: p.id,
      handle: p.handle,
      displayName: p.display_name,
      founderBadge: Boolean(p.founder_badge),
      avatarColor: p.avatar_color,
      avatarUrl: avatarUrl(p.handle, p.avatar_id),
    })),
  };
}

export async function canadianTopic(viewer: SessionUser, tag: string) {
  // Return only exact, currently promotable Canadian posts, not substring or
  // generic search results. The same privacy rules apply even to staff viewers.
  const rows = await sql<PostRow>(
    `select ${POST_SELECT}
     ${POST_JOINS}
     where exists (select 1 from post_hashtags ph where ph.post_id = p.id and ph.tag = $3)
       ${canadianDiscoverySql()}
     order by p.created_at desc limit 30`,
    [viewer.id, CANADIAN_LOCATION_PATTERN, tag],
  );
  return presentPosts(viewer, rows);
}
