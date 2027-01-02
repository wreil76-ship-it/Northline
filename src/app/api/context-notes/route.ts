import { recordModerationEvent } from "@/lib/moderation-notification-events";
import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { sql, withTransaction, sqlOne } from "@/lib/db";
import { hitRateLimit } from "@/lib/rate-limit";
import { cleanText } from "@/lib/text";
import { detectPii } from "@/lib/pii";
import { publicAgeSql } from "@/lib/age-policy";
import { NOTE_ELIGIBLE, normalizeContextSource, validNoteId } from "@/lib/context-note-policy";
import {protectPublicLinks,PUBLIC_LINK_WARNING} from "@/lib/public-link-privacy";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const notes = await sql(
    `select n.id, n.body, n.status, n.created_at
       from context_notes n where n.author_id = $1
      order by n.created_at desc, n.id desc limit 40`, [session.user.id]);
  return json({ notes });
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  if (await hitRateLimit(`context-note:${session.user.id}`, 6, 600_000)) {
    return error("Too many notes submitted. Try again in a few minutes.", 429);
  }
  const input = await readJson(request);
  const postId = input?.postId;
  if (!validNoteId(postId)) return error("Post not found.", 404);
  const protectedBody=protectPublicLinks(cleanText(input?.body,501));
  const protectedSource=protectPublicLinks(typeof input?.sourceUrl==="string"?input.sourceUrl:"");
  if(protectedBody.blocked||protectedSource.blocked)return error(PUBLIC_LINK_WARNING,422);
  const body=protectedBody.text;
  if (body.length < 20 || body.length > 500) return error("Write a note between 20 and 500 characters.", 400);
  if (detectPii(body).length || /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i.test(body)) {
    return error("Remove personal information before submitting your note.", 400);
  }
  const source = normalizeContextSource(protectedSource.text);
  if (!source) return error("Add a public HTTPS source link without any login information.", 400);

  const post = await sqlOne<{ author_id: string }>(
    `select p.author_id from posts p join users u on u.id = p.author_id
     where p.id = $1 and ${NOTE_ELIGIBLE} and ${publicAgeSql("u")} and not exists (
       select 1 from blocks b where (b.blocker_id = p.author_id and b.blocked_id = $2)
         or (b.blocker_id = $2 and b.blocked_id = p.author_id)
     )`, [postId, session.user.id]);
  if (!post) return error("Notes are available only on visible, public original posts.", 404);
  if (post.author_id === session.user.id) return error("You can add context to your own post in a reply.", 403);

  const note = await withTransaction(async query => {
    const [created] = await query<{id:string}>(`insert into context_notes(post_id,author_id,body,source_url)
      values($1,$2,$3,$4) on conflict do nothing returning id`, [postId,session.user.id,body,source.url]);
    if(created) await recordModerationEvent(query,session.user.id,"context_note",created.id,"review_needed");
    return created;
  });
  if (!note) return error("You already have a pending or published note on this post.", 409);
  return json({ id: note.id, status: "pending" }, 201);
}

export async function DELETE(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const id = new URL(request.url).searchParams.get("id");
  if (!validNoteId(id)) return error("Note not found.", 404);
  const note = await sqlOne(
    `update context_notes set status = 'withdrawn'
     where id = $1 and author_id = $2 and status in ('pending', 'published') returning id`,
    [id, session.user.id]);
  return note ? json({ ok: true }) : error("Note not found.", 404);
}
