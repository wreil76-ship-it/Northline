import { isResponse, requireUser } from "@/lib/guard";
import { sqlOne, withTransaction } from "@/lib/db";
import { lockChildSafetyHoldGate } from "@/lib/child-safety-holds";
import { lockFounderState } from "@/lib/founder-badges";
import { forgetEngagement } from "@/lib/engagement";
import { clearSessionCookie, error, json, readJson } from "@/lib/http";
import { deleteUpload } from "@/lib/uploads";
import { attemptRemotePurge } from "@/lib/podcast-remote-lifecycle";
import { podcastAccountHash } from "@/lib/podcasts";
import { podcastDirectAccountHash } from "@/lib/podcast-direct-budget";
import { hashToken, verifyPassword } from "@/lib/crypto";
import { clientIp, rateLimitRetryAfter } from "@/lib/rate-limit";
import { sessionExpired } from "@/lib/limits";

export async function DELETE(request: Request) {
  const session = await requireUser(request, { mutate: true, accountOnly: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  // Never use a request-supplied handle or ID to choose the account. Older
  // clients fail closed and can still complete deletion in the signed-in web UI.
  const password = typeof body?.password === "string" ? body.password : "";
  if (!body || body.confirmed !== true || !password || password.length > 128 ||
      Object.keys(body).some(key => key !== "password" && key !== "confirmed")) {
    return error("Account deletion requires your current password and confirmation. Open https://joingiver.ca/settings in your browser, sign in and choose Delete my account.", 400);
  }
  // Atomic admission across sessions and IPs, before expensive scrypt. Store
  // only pseudonymous rate-limit keys, never the supplied password or body.
  const retryAfter = await rateLimitRetryAfter([
    { bucket: `account-delete:${hashToken(session.user.id)}`, limit: 5, windowMs: 15 * 60_000 },
    { bucket: `account-delete-ip:${hashToken(clientIp(request))}`, limit: 30, windowMs: 15 * 60_000 },
  ]);
  if (retryAfter !== null) return json({error:"Too many account deletion attempts. Try again later."}, 429, {"retry-after":String(retryAfter)});
  const credential = await sqlOne<{password_hash:string}>("select password_hash from users where id=$1 and suspended=false", [session.user.id]);
  if (!credential || !(await verifyPassword(password, credential.password_hash))) {
    return error("That password did not match.", 403);
  }
  const owned = await withTransaction(async (query) => {
    await lockChildSafetyHoldGate(query);
    await lockFounderState(query);
    // Serialize with password reset, suspension and deletion. Recheck both
    // the verified hash and this specific active session before any mutation.
    const [account] = await query<{password_hash:string}>("select password_hash from users where id=$1 and suspended=false for update", [session.user.id]);
    if (!account || account.password_hash !== credential.password_hash) return null;
    const [active] = await query<{created_at:string;last_seen_at:string}>("select created_at,last_seen_at from sessions where id=$1 and user_id=$2 and revoked_at is null for update", [session.sessionId,session.user.id]);
    if (!active || sessionExpired(active.created_at, active.last_seen_at)) return null;
    // Preserve only the explicitly selected quarantined rows; normal account/cascade deletion stays unchanged.
    const files=await query<{ id:string }>("select id from media where owner_id=$1 and not safety_quarantined and podcast_remote_object_id is null",[session.user.id]);
    // Retain only opaque IDs in the deletion transaction. The SQL outbox triggers
    // durably retire them on media/job cascade; no worker call inside this lock.
    const remote=await query<{object_id:string}>(`select podcast_remote_object_id as object_id from media where owner_id=$1 and not safety_quarantined and podcast_remote_object_id is not null
      union select j.object_id from podcast_worker_jobs j where j.user_id=$1 and not exists(select 1 from media m where m.podcast_remote_object_id=j.object_id and m.safety_quarantined)`,[session.user.id]);
    // Descendants of a retained root must still follow the ordinary account-deletion cascade.
    // Each separately held descendant was already detached from its parent at quarantine.
    await query("delete from posts where reply_to_id in (select p.id from posts p join child_safety_holds h on h.post_id=p.id and h.state='active' where p.author_id=$1 and p.safety_quarantined) and not safety_quarantined",[session.user.id]);
    const retained=await query<{id:string}>("select p.id from posts p join child_safety_holds h on h.post_id=p.id and h.state='active' where p.author_id=$1 and p.safety_quarantined",[session.user.id]);
    const retainedIds=retained.map(p=>p.id);
    if(retainedIds.length){
      for(const table of ["likes","boosts","bookmarks","post_views","context_notes","post_hashtags","mentions","jukebox_tracks","post_photos"])await query(`delete from ${table} where post_id=any($1::uuid[])`,[retainedIds]);
      await query("update posts p set body='',giphy_id=null,pii_flags='{}' where p.id=any($1::uuid[]) and exists(select 1 from child_safety_holds h where h.post_id=p.id and h.state='active' and h.evidence_version='report_time_revision' and h.revision_id is not null)",[retainedIds]);
      await query("delete from post_edit_history e where post_id=any($1::uuid[]) and not exists(select 1 from child_safety_holds h where h.revision_id=e.id and h.state='active')",[retainedIds]);
      await query("update posts set quote_of_id=null where quote_of_id=any($1::uuid[])",[retainedIds]);
      await query("update reports r set target_post_id=null,details='',moderator_note=null where target_post_id=any($1::uuid[]) and not exists(select 1 from child_safety_holds h where h.report_id=r.id and h.state='active')",[retainedIds]);
    }
    await query("update posts p set author_id=null where author_id=$1 and safety_quarantined and exists(select 1 from child_safety_holds h where h.post_id=p.id and h.state='active')",[session.user.id]);
    await query("update media set owner_id=null where owner_id=$1 and safety_quarantined",[session.user.id]);
    await query("update direct_messages set sender_id=case when sender_id=$1 then null else sender_id end, recipient_id=case when recipient_id=$1 then null else recipient_id end where safety_quarantined and (sender_id=$1 or recipient_id=$1)",[session.user.id]);
    await query("update reports r set reporter_id=null where reporter_id=$1 and exists(select 1 from child_safety_holds h where h.report_id=r.id and h.state='active')",[session.user.id]);
    // A community GIF child referral immediately disables the shared asset.
    // If its reporter deletes before triage, retain only the minimal anonymous
    // restricted referral so the designated owner can disposition it. No member
    // identity or copied evidence is retained by this exception.
    await query(`update reports r set reporter_id=null,details='',message_evidence=null,moderator_note=null
      where r.reporter_id=$1 and r.target_type='community_gif' and r.category='child_safety'
      and r.status in ('open','reviewing') and exists(select 1 from community_gifs g join media m on m.id=g.media_id where g.media_id=r.community_gif_media_id and g.safety_reported and m.owner_id is distinct from $1)`,[session.user.id]);
    await query(`update reports r set reporter_id=null,details='',message_evidence=null,moderator_note=null
      where r.reporter_id=$1 and r.target_type='podcast_episode' and r.category='child_safety' and r.status in ('open','reviewing')
      and exists(select 1 from podcast_episodes e join media m on m.id=e.media_id where e.media_id=r.podcast_media_id and e.safety_reported and m.owner_id is distinct from $1)`,[session.user.id]);
    // Retain only the selected, lawfully held live text; no default recording,
    // history, or copy. Ordinary unheld chat cascades with author deletion.
    await query("update go_live_chat_messages m set author_id=null where author_id=$1 and safety_quarantined and exists(select 1 from child_safety_holds h where h.live_message_id=m.id and h.state='active')",[session.user.id]);
    await query(`update reports r set reporter_id=null,details='',message_evidence=null,moderator_note=null where r.reporter_id=$1 and r.category='child_safety' and r.status in ('open','reviewing')
      and exists(select 1 from go_live_report_links l join go_live_chat_messages m on m.id=l.message_id where l.report_id=r.id and m.safety_quarantined and m.author_id is distinct from $1)`,[session.user.id]);
    await query("delete from podcast_bandwidth_member where member_hash=$1",[podcastAccountHash(session.user.id)]);
    await query("delete from podcast_direct_bandwidth_member where member_hash=$1",[podcastDirectAccountHash(session.user.id)]);
    await forgetEngagement(query,session.user.id);
    await query("delete from users where id = $1", [session.user.id]);
    return {files,remote};
  });
  if (!owned) return error("Your session or password changed. Sign in again and confirm deletion.", 403);
  for (const row of owned.files) await deleteUpload(row.id);
  // Account and recording access are already revoked. Bound synchronous cleanup;
  // an unavailable worker does not undo deletion or pretend its files are gone.
  const purged=await Promise.all(owned.remote.slice(0,4).map(row=>attemptRemotePurge(row.object_id)));
  const remoteMediaPurgePending=owned.remote.length>purged.length||purged.some(ok=>!ok);
  const response = json({ ok: true,...(remoteMediaPurgePending?{remoteMediaPurgePending:true}:{}) });
  clearSessionCookie(response, request);
  return response;
}
