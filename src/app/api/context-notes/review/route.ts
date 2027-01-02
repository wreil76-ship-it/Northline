import { recordModerationEvent } from "@/lib/moderation-notification-events";
import { isResponse, requireUser } from "@/lib/guard";
import { isAdminUser } from "@/lib/admin";
import { error, json, readJson } from "@/lib/http";
import { sql, withTransaction } from "@/lib/db";
import { NOTE_ELIGIBLE, validNoteId } from "@/lib/context-note-policy";

async function reviewer(request: Request, mutate = false) {
  const session = await requireUser(request, { mutate });
  if (isResponse(session)) return session;
  return session.user.role === "moderator" || await isAdminUser(session.user)
    ? session : error("Moderator access required.", 403);
}

export async function GET(request: Request) {
  const session = await reviewer(request);
  if (isResponse(session)) return session;
  const params = new URL(request.url).searchParams;
  const status = params.get("status") === "published" ? "published" : "pending";
  const page = Math.min(10000, Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1));
  const notes = await sql(
    `select n.id, n.body, n.source_url, n.status, n.created_at, p.id as post_id, p.body as post_body,
            u.handle as post_handle,
            (n.author_id = $2 or p.author_id = $2) as conflict
       from context_notes n join posts p on p.id = n.post_id
       join users u on u.id = p.author_id join users c on c.id = n.author_id
      where n.status = $1 and ${NOTE_ELIGIBLE} and not c.suspended
      order by n.created_at ${status === "published" ? "desc" : "asc"}, n.id asc limit 21 offset $3`,
    [status, session.user.id, (page - 1) * 20]);
  return json({ notes: notes.slice(0, 20), hasMore: notes.length > 20 });
}

export async function POST(request: Request) {
  const session = await reviewer(request, true);
  if (isResponse(session)) return session;
  const input = await readJson(request);
  const id = input?.id;
  const action = input?.action;
  if (!validNoteId(id)) return error("Note not found.", 404);
  if (action !== "publish" && action !== "decline" && action !== "withdraw") return error("Choose a review action.", 400);

  const result = await withTransaction(async (query) => {
    const [target] = await query<{ post_id: string; author_id: string; post_author: string }>(
      `select p.id as post_id, n.author_id, p.author_id as post_author
         from context_notes n join posts p on p.id = n.post_id
         join users u on u.id = p.author_id join users c on c.id = n.author_id
        where n.id = $1 and ${NOTE_ELIGIBLE} and not c.suspended
        for update of p`, [id]);
    if (!target) return { status: 404, message: "That note’s post is no longer available for review." };
    if (target.author_id === session.user.id || target.post_author === session.user.id) {
      return { status: 403, message: "Another moderator must review a note you wrote or a note on your post." };
    }
    if (action === "publish" && (await query(
      "select 1 from context_notes where post_id = $1 and status = 'published'", [target.post_id],
    )).length) return { status: 409, message: "This post already shows a note. Withdraw it first to replace it." };

    const next = action === "publish" ? "published" : action === "decline" ? "declined" : "withdrawn";
    const rows = await query(
      `update context_notes set status = $2, reviewer_id = $3, reviewed_at = now()
        where id = $1 and status = $4 returning id`, [id, next, session.user.id, action === "withdraw" ? "published" : "pending"]);
    if(rows.length && action === "publish") await recordModerationEvent(query,target.author_id,"context_note",id,"approval");
    return rows.length ? { status: 200, message: next } : { status: 409, message: "This note already changed. Refresh the queue." };
  });
  return result.status === 200 ? json({ ok: true, status: result.message }) : error(result.message, result.status);
}
