import { podcastAccountHash } from "@/lib/podcasts";
import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { ownEngagementPresence } from "@/lib/engagement";
import { publicAgeSql, ageRestricted } from "@/lib/age-policy";

export async function GET(request: Request) {
  const session = await requireUser(request, { accountOnly: true });
  if (isResponse(session)) return session;
  const userId = session.user.id;
  const restricted = ageRestricted(session.user);
  const [profile] = await sql(
    `select handle, display_name, email, bio, province, visibility, hide_follow_lists, search_indexable, founder_badge,
            mention_policy, reply_policy, dm_policy, notifications_seen_at, follower_notifications_seen_at, radar_notifications_seen_at, created_at, avatar_id is not null as has_avatar,
            age_band, age_declared_at
     from users where id = $1`,
    [userId],
  );
  const posts = await sql("select id, body, reply_to_id, quote_of_id, reply_control, giphy_id, created_at, edited_at from posts where author_id = $1 and not safety_quarantined", [
    userId,
  ]);
  const postEdits = await sql("select e.post_id,e.body,e.replaced_at from post_edit_history e join posts p on p.id=e.post_id where p.author_id=$1 and not p.safety_quarantined order by e.replaced_at,e.id",[userId]);
  const likes = await sql("select post_id, reaction, created_at from likes where user_id = $1", [userId]);
  const boosts = await sql("select post_id, created_at from boosts where user_id = $1", [userId]);
  const bookmarks = await sql("select post_id, created_at from bookmarks where user_id = $1", [userId]);
  const following = await sql(
    `select case when ${restricted ? "false" : publicAgeSql("u")} then u.handle else null end as handle, f.status, f.created_at, f.radar_since from follows f join users u on u.id = f.followee_id where f.follower_id = $1`,
    [userId],
  );
  const followers = await sql(
    `select case when ${restricted ? "false" : publicAgeSql("u")} then u.handle else null end as handle, f.status, f.created_at, f.alerted_at from follows f join users u on u.id = f.follower_id where f.followee_id = $1`,
    [userId],
  );
  const blocks = await sql(
    `select case when ${restricted ? "false" : publicAgeSql("u")} then u.handle else null end as handle, b.created_at from blocks b join users u on u.id = b.blocked_id where b.blocker_id = $1`,
    [userId],
  );
  const mutes = await sql(
    `select case when ${restricted ? "false" : publicAgeSql("u")} then u.handle else null end as handle, m.created_at from mutes m join users u on u.id = m.muted_id where m.muter_id = $1`,
    [userId],
  );
  const keywords = await sql("select phrase, created_at from muted_keywords where user_id = $1", [userId]);
  const reports = await sql(
    "select target_type, category, case when category='child_safety' then '' else details end as details, status, outcome, case when category='child_safety' then null else moderator_note end as moderator_note, created_at from reports r where reporter_id = $1 and (category='child_safety' or (not exists(select 1 from posts held where held.id=r.target_post_id and held.safety_quarantined) and not exists(select 1 from direct_messages held where held.id=r.message_id and held.safety_quarantined) and not exists(select 1 from media held where held.id=r.community_gif_media_id and held.safety_quarantined) and not exists(select 1 from community_gifs cg where cg.media_id=r.community_gif_media_id and cg.safety_reported) and not exists(select 1 from media pm where pm.id=r.podcast_media_id and pm.safety_quarantined) and not exists(select 1 from podcast_episodes pe where pe.media_id=r.podcast_media_id and pe.safety_reported) and not exists(select 1 from go_live_report_links l join go_live_chat_messages lm on lm.id=l.message_id where l.report_id=r.id and lm.safety_quarantined)))",
    [userId],
  );

  const communityGifUploads=await sql("select g.title,g.tags,g.listed,g.credit,g.rights_confirmed_at,m.created_at,m.review_status from community_gifs g join media m on m.id=g.media_id where m.owner_id=$1 and not g.safety_reported and not m.safety_quarantined",[userId]);
  const podcastShows=await sql("select id,title,description,listed,created_at from podcast_shows where owner_id=$1",[userId]);
  const podcastEpisodes=await sql("select e.id,e.title,e.description,e.duration_ms,e.rights_confirmed_at,e.created_at,m.review_status from podcast_episodes e join podcast_shows s on s.id=e.show_id left join media m on m.id=e.media_id where s.owner_id=$1 and not e.safety_reported and (m.id is null or not m.safety_quarantined)",[userId]);
  const podcastSavedShows=await sql("select show_id from podcast_saved_shows where user_id=$1",[userId]);
  const podcastByteAllowance=await sql("select month,bytes::text as bytes from podcast_bandwidth_member where member_hash=$1",[podcastAccountHash(userId)]);
  const ownLiveMessages=await sql("select id,body,created_at from go_live_chat_messages where author_id=$1 and not safety_quarantined order by created_at,id",[userId]);
  const contextNotes = await sql(
    "select body, source_url, status, created_at from context_notes where author_id = $1",
    [userId],
  );
  const directMessages = await sql(
    `select d.id, case when d.sender_id=$1 or ${restricted ? "false" : publicAgeSql("sender")} then d.body else null end as body, d.created_at,
      case when d.sender_id=$1 or ${restricted ? "false" : publicAgeSql("sender")} then sender.handle else null end as sender,
      case when d.recipient_id=$1 or ${restricted ? "false" : publicAgeSql("recipient")} then recipient.handle else null end as recipient
      from direct_messages d join users sender on sender.id = d.sender_id
      join users recipient on recipient.id = d.recipient_id
      where (d.sender_id = $1 or d.recipient_id = $1) and not d.safety_quarantined order by d.created_at, d.id`,
    [userId],
  );
  const viewedPosts = await sql("select post_id from post_views where viewer_id = $1", [userId]);
  const pushPreferences = await sql(`select d.environment, d.dm, d.reply, d.follower, d.radar, d.updated_at
    from native_push_devices d join sessions s on d.session_id = s.id
    where s.user_id = $1 and s.revoked_at is null`, [userId]);
  const payload = {
    exportedAt: new Date().toISOString(),
    notice: "Privacy-aligned export of personal data held for this account. Other protected or undeclared members’ identities and inbound messages are withheld when eligibility restrictions apply; contact support for assistance.",
    profile,
    posts,
    postEdits,
    communityGifUploads,
    podcastShows,podcastEpisodes,podcastSavedShows,podcastByteAllowance,ownLiveMessages,
    likes,
    boosts,
    bookmarks,
    following,
    followers,
    blocks,
    mutes,
    keywords,
    reports,
    contextNotes,
    directMessages,
    viewedPosts,
    pushPreferences,
    optionalUsagePresence: await ownEngagementPresence(userId),
  };

  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="giver-export.json"',
      "cache-control": "private, no-store",
    },
  });
}
