import { podcastsEnabled,validPodcastRef,reportPodcast } from "@/lib/podcasts";
import { isAdminUser } from "@/lib/admin";
import { communityGifsEnabled,validCommunityGif,reportCommunityGif } from "@/lib/community-gifs";
import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne, withTransaction } from "@/lib/db";
import { lockChildSafetyHoldGate } from "@/lib/child-safety-holds";
import { error, json, readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { blockedEitherWay, canViewAuthor, canViewPost } from "@/lib/social";
import { validDmId } from "@/lib/direct-messages";
import { cleanText } from "@/lib/text";
import {publicLinkText} from "@/lib/public-link-privacy";

import { publicAgeSql } from "@/lib/age-policy";
import { CHILD_SAFETY_REPORT_CATEGORY, REPORT_CATEGORY_VALUES } from "@/lib/report-categories";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const rows = await sql<{
    id: string;
    target_type: string;
    category: string;
    details: string;
    status: string;
    outcome: string | null;
    moderator_note: string | null;
    created_at: string;
    resolved_at: string | null;
    post_body: string | null;
    target_handle: string | null;
    target_post_id: string | null;
  }>(
    `select r.id, r.target_type, r.category, r.details, r.status, r.outcome, r.moderator_note, r.created_at, r.resolved_at,
            case when r.category = $2 then null else p.body end as post_body, case when r.target_type not in ('community_gif','podcast_episode') and ${publicAgeSql("u")} then u.handle else null end as target_handle, r.target_post_id
     from reports r
     left join posts p on p.id = r.target_post_id and not p.safety_quarantined
     left join users u on u.id = r.target_user_id
     where r.reporter_id = $1 and (r.category=$2 or (not exists(select 1 from posts held where held.id=r.target_post_id and held.safety_quarantined) and not exists(select 1 from direct_messages held where held.id=r.message_id and held.safety_quarantined) and not exists(select 1 from media held where held.id=r.community_gif_media_id and held.safety_quarantined) and not exists(select 1 from community_gifs cg where cg.media_id=r.community_gif_media_id and cg.safety_reported) and not exists(select 1 from media pm where pm.id=r.podcast_media_id and pm.safety_quarantined) and not exists(select 1 from podcast_episodes pe where pe.media_id=r.podcast_media_id and pe.safety_reported) and not exists(select 1 from go_live_report_links l join go_live_chat_messages lm on lm.id=l.message_id where l.report_id=r.id and lm.safety_quarantined)))
     order by r.created_at desc
     limit 50`,
    [session.user.id, CHILD_SAFETY_REPORT_CATEGORY],
  );

  const reports = [];
  for (const row of rows) {
    let postBody = row.post_body;
    if (row.category !== CHILD_SAFETY_REPORT_CATEGORY && row.target_type === "post" && row.target_post_id) {
      const visible = await canViewPost(session.user, row.target_post_id);
      if (!visible) postBody = null;
    }
    reports.push({
      id: row.id,
      target_type: row.target_type,
      category: row.category,
      details: row.category === CHILD_SAFETY_REPORT_CATEGORY ? "" : publicLinkText(row.details??""),
      status: row.status,
      outcome: row.outcome,
      moderator_note: row.category === CHILD_SAFETY_REPORT_CATEGORY || row.moderator_note===null?null:publicLinkText(row.moderator_note),
      created_at: row.created_at,
      resolved_at: row.resolved_at,
      post_body: postBody===null?null:publicLinkText(postBody),
      target_handle: row.target_handle,
    });
  }
  return json({ reports });
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit(`report:${session.user.id}`, 10, 60_000)) {
    return error("Too many reports. Try again shortly.", 429);
  }
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);
  const category = typeof body.category === "string" ? body.category : "";
  if (!REPORT_CATEGORY_VALUES.has(category)) return error("Choose a report category.", 400);
  // Child safety reports are metadata-only referrals. Do not duplicate the selected message or accept pasted evidence.
  const details = category === CHILD_SAFETY_REPORT_CATEGORY ? "" : cleanText(body.details, 500);
  if(body.targetType==="community_gif"){
    if(!communityGifsEnabled()||!validCommunityGif(body.gifId)||(body.postId!=null&&!validCommunityGif(body.postId)))return error("GIF unavailable.",404);
    const result=await reportCommunityGif(session.user.id,body.gifId,category,body.postId??null,session.user.role==="moderator"||await isAdminUser(session.user));
    return "error" in result?error(result.error??"GIF unavailable.",result.status):json({ok:true},result.status);
  }
  if(body.targetType==="podcast_episode"){
    if(session.user.age_band!=="adult"||!podcastsEnabled()||!validPodcastRef(body.episodeId))return error("Episode unavailable.",404);
    const result=await reportPodcast(session.user.id,body.episodeId,category,details,session.user.role==="moderator"||await isAdminUser(session.user));
    return "error" in result?error(result.error??"Episode unavailable.",result.status):json({ok:true},result.status);
  }
  const targetType = body.targetType === "message" || body.targetType === "profile" ? body.targetType : "post";

  if (targetType === "message") {
    if (!validDmId(body.messageId)) return error("Message unavailable.", 404);
    const report = await withTransaction(async query=>{
      await lockChildSafetyHoldGate(query);
      const [row]=await query(
      `insert into reports (reporter_id, target_type, target_user_id, category, details, message_id, message_evidence)
       select $1, 'message', d.sender_id, $3, $4, d.id, case when $3 = $5 then null else d.body end from direct_messages d
       where d.id = $2 and d.recipient_id = $1 and not d.safety_quarantined
       on conflict do nothing returning id`,
      [session.user.id, body.messageId, category, details, CHILD_SAFETY_REPORT_CATEGORY],
    );return row;
    });
    if (!report) return error("Message unavailable or already reported.", 404);
  } else if (targetType === "post") {
    const postId = typeof body.postId === "string" ? body.postId : "";
    const post = await sqlOne<{ id: string; author_id: string }>("select id, author_id from posts where id = $1", [postId]);
    if (!post || !(await canViewPost(session.user, post.id))) return error("Post not found.", 404);
    if (post.author_id === session.user.id) return error("You cannot report your own post.", 400);
    await sql(
      `insert into reports (reporter_id, target_type, target_post_id, target_user_id, category, details)
       values ($1, 'post', $2, $3, $4, $5)`,
      [session.user.id, post.id, post.author_id, category, details],
    );
  } else {
    const handle = cleanText(body.handle, 20).toLowerCase();
    const user = await sqlOne<{ id: string; visibility: string; suspended: boolean }>(
      "select id, visibility, suspended from users where handle = $1",
      [handle],
    );
    if (
      !user ||
      (user.suspended && session.user.role !== "moderator") ||
      (await blockedEitherWay(session.user.id, user.id)) ||
      !(await canViewAuthor(session.user, user.id, user.visibility))
    ) {
      return error("Account not found.", 404);
    }
    if (user.id === session.user.id) return error("You cannot report your own profile.", 400);
    await sql(
      `insert into reports (reporter_id, target_type, target_user_id, category, details)
       values ($1, 'profile', $2, $3, $4)`,
      [session.user.id, user.id, category, details],
    );
  }
  return json({ ok: true }, 201);
}
