import { isResponse, requireUser } from "@/lib/guard";
import { sql, withTransaction } from "@/lib/db";
import { lockChildSafetyHoldGate } from "@/lib/child-safety-holds";
import { error, json, readJson } from "@/lib/http";
import { cleanText } from "@/lib/text";
import { parseAdminHandles } from "@/lib/admin";
import { CHILD_SAFETY_REPORT_CATEGORY } from "@/lib/report-categories";
import { attemptRemotePurge } from "@/lib/podcast-remote-lifecycle";

const ACTIONS = new Set(["remove", "hide", "warn", "suspend", "dismiss", "review"]);

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true, reportReviewer: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const body = await readJson(request);
  const action = typeof body?.action === "string" ? body.action : "";
  const note = cleanText(body?.note, 500);
  if (!ACTIONS.has(action)) return error("Unknown moderation action.", 400);
  if ((action === "dismiss" || action === "warn" || action === "suspend") && note.length < 4) {
    return error("Write a short reason for this action.", 400);
  }

  // Serialize human decisions on the same case, including its side effects.
  let remoteObject:string|null=null;
  const response=await withTransaction(async (query) => {
    await lockChildSafetyHoldGate(query);
    const [report] = await query<{
      id: string;
      target_post_id: string | null;
      target_user_id: string | null;
      status: string;
      category: string;
      message_id: string|null;
      community_gif_media_id:string|null;
      podcast_media_id:string|null;
      target_type:string;
    }>("select id, target_post_id, target_user_id, status, category, message_id,community_gif_media_id,podcast_media_id,target_type from reports where id = $1 for update", [id]);
    if (!report) return error("Report not found.", 404);
    if(report.category!==CHILD_SAFETY_REPORT_CATEGORY && (await query("select report_id from go_live_report_links where report_id=$1",[id])).length) return error("Open this exact Live report in the Giv’er web moderation queue.",409);
    if(report.category!==CHILD_SAFETY_REPORT_CATEGORY){
      if(['community_gif','podcast_episode'].includes(report.target_type)&&report.target_user_id===session.user.id)return error(report.target_type==="community_gif"?"Another authorized moderator must review reports about your own GIF.":"Another authorized moderator must review reports about your own recording.",403);
      const [held]=await query("select 1 where exists(select 1 from posts where id=$1 and safety_quarantined) or exists(select 1 from direct_messages where id=$2 and safety_quarantined) or exists(select 1 from media where id=$3 and safety_quarantined) or exists(select 1 from community_gifs where media_id=$3 and safety_reported) or exists(select 1 from media where id=$4 and safety_quarantined) or exists(select 1 from podcast_episodes where media_id=$4 and safety_reported)",[report.target_post_id,report.message_id,report.community_gif_media_id,report.podcast_media_id]);
      if(held)return error("Report not found.",404);
    }
    if (report.category === CHILD_SAFETY_REPORT_CATEGORY) {
      if (!parseAdminHandles().includes(session.user.handle.toLowerCase())) return error("Report not found.", 404);
      if (action !== "review") return error("Child safety cases require the separate restricted safeguarding process.", 409);
    }
    if (!["open", "reviewing"].includes(report.status)) {
      return error("This report is already closed. Refresh the queue.", 409);
    }
    if ((action === "warn" || action === "suspend") && !report.target_user_id) return error("Account no longer available for this report.", 404);
    if ((action === "hide" || action === "remove") && !report.target_post_id && !report.community_gif_media_id && !report.podcast_media_id) return error("Choose an account action for this report.", 400);

    if (action === "review") {
      await query("update reports set status = 'reviewing', moderator_id = $2 where id = $1", [id, session.user.id]);
      return json({ ok: true });
    }

    if(action==="remove"&&report.podcast_media_id){
      const [removed]=await query<{podcast_remote_object_id:string|null}>("delete from media where id=$1 and podcast_audio and not safety_quarantined returning podcast_remote_object_id",[report.podcast_media_id]);
      remoteObject=removed?.podcast_remote_object_id??null;
    }
    if(action==="hide"&&report.podcast_media_id)await query("update media set review_status='rejected' where id=$1 and podcast_audio and not safety_quarantined",[report.podcast_media_id]);
    if(action==="remove"&&report.community_gif_media_id)await query("delete from media where id=$1 and community_gif and not safety_quarantined",[report.community_gif_media_id]);
    if(action==="hide"&&report.community_gif_media_id){
      await query("update community_gifs set listed=false,credit=false,title='',tags='{}' where media_id=$1",[report.community_gif_media_id]);
      await query("update media set review_status='rejected' where id=$1 and community_gif and not safety_quarantined",[report.community_gif_media_id]);
    }
    if (action === "hide" && report.target_post_id) {
      await query("update posts set hidden = true where id = $1", [report.target_post_id]);
    }
    if (action === "remove" && report.target_post_id) {
      await query("update posts set removed = true, giphy_id = null, community_gif_id=null, hidden = true where id = $1", [report.target_post_id]);
    }
    if (action === "warn" && report.target_user_id) {
      await query("update users set warning_note = $2 where id = $1", [report.target_user_id, note]);
    }
    if (action === "suspend" && report.target_user_id) {
      const [target] = await query<{ handle: string }>("select handle from users where id = $1", [report.target_user_id]);
      if (target && parseAdminHandles().includes(target.handle.toLowerCase())) {
        return error("Configured owners cannot be suspended from the moderation queue.", 403);
      }
      await query("update users set suspended = true, warning_note = $2 where id = $1", [report.target_user_id, note]);
      await query("update sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [report.target_user_id]);
    }

    const outcome =
      action === "remove"
        ? (report.podcast_media_id?(remoteObject?"Podcast episode access removed; physical remote removal queued":"Podcast episode removed"):report.community_gif_media_id?"GIF removed":"Post removed")
        : action === "hide"
          ? (report.podcast_media_id?"Podcast episode hidden":report.community_gif_media_id?"GIF hidden":"Post hidden")
          : action === "warn"
            ? "User warned"
            : action === "suspend"
              ? "Account suspended"
              : "Dismissed";

    await query(
      `update reports
       set status = $2, outcome = $3, moderator_note = $4, moderator_id = $5, resolved_at = now()
       where id = $1`,
      [id, action === "dismiss" ? "dismissed" : "resolved", outcome, note || outcome, session.user.id],
    );
    return json({ ok: true, outcome });
  });
  if(response.ok&&remoteObject){
    const purged=await attemptRemotePurge(remoteObject);
    if(purged)await sql("update reports set outcome='Podcast episode removed' where id=$1 and outcome='Podcast episode access removed; physical remote removal queued'",[id]).catch(()=>undefined);
    return json({ok:true,outcome:purged?"Podcast episode removed":"Podcast episode access removed; physical remote removal pending",...(purged?{}:{remoteMediaPurgePending:true})});
  }
  return response;
}
