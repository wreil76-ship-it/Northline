import { isResponse, requireUser } from "@/lib/guard";
import { withTransaction } from "@/lib/db";
import { lockChildSafetyHoldGate } from "@/lib/child-safety-holds";
import { lockFounderState } from "@/lib/founder-badges";
import { forgetEngagement } from "@/lib/engagement";
import { clearSessionCookie, error, json, readJson } from "@/lib/http";
import { deleteUpload } from "@/lib/uploads";

export async function DELETE(request: Request) {
  const session = await requireUser(request, { mutate: true, accountOnly: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  if (body?.confirm !== session.user.handle) {
    return error("Type your handle to confirm deletion.", 400);
  }
  const owned = await withTransaction(async (query) => {
    await lockChildSafetyHoldGate(query);
    await lockFounderState(query);
    await query("select id from users where id=$1 for update",[session.user.id]);
    // Preserve only the explicitly selected quarantined rows; normal account/cascade deletion stays unchanged.
    const files=await query<{ id:string }>("select id from media where owner_id=$1 and not safety_quarantined",[session.user.id]);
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
    await forgetEngagement(query,session.user.id);
    await query("delete from users where id = $1", [session.user.id]);
    return files;
  });
  for (const row of owned) await deleteUpload(row.id);
  const response = json({ ok: true });
  clearSessionCookie(response, request);
  return response;
}
