import type { SqlQuery } from "./db";

export type ModerationItem = "gif" | "meme" | "context_note";
export type ModerationEvent = "approval" | "review_needed";

// Call only within the successful submission/approval transaction.
export async function recordModerationEvent(query: SqlQuery, owner: string, item: ModerationItem, id: string, kind: ModerationEvent) {
  await query(`insert into moderation_notification_events(owner_id,item_type,item_id,event_kind)
    values($1,$2,$3,$4) on conflict (item_type,item_id,event_kind) do nothing`, [owner,item,id,kind]);
}
