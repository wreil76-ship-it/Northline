import type {SqlQuery} from './db';
/** Call only within existing safety/worker gate after a confirmed room close.
 * No copies; quarantined or open reported text remains restricted. */
export async function retireClosedLiveDiscussionLocked(q:SqlQuery){
 const gone=await q<{id:string}>(`delete from go_live_chat_messages m using go_live_rooms room where room.id=m.room_id and room.status='closed' and not m.safety_quarantined and not exists(select 1 from go_live_report_links l join reports r on r.id=l.report_id where l.message_id=m.id and r.status in ('open','reviewing')) returning m.id`);
 return gone.length;
}
