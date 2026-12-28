import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { getThread } from "@/lib/social";
import { editPost } from "@/lib/edit-post";
import { isNewAccount, socialRateResponse } from "@/lib/social-abuse";
import { publicationSafetyProblem } from "@/lib/publication-safety";
import { cleanText, extractMentions } from "@/lib/text";
import {protectPublicLinks,PUBLIC_LINK_WARNING} from "@/lib/public-link-privacy";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const thread = await getThread(session.user, id);
  if (!thread) return error("Post not found.", 404);
  return json(thread);
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const result = await sql(
    `with removed_post as (update posts set removed = true, giphy_id = null,community_gif_id=null where id = $1 and author_id = $2 and removed = false returning id),
     cleared as (update users set pinned_post_id = null where id = $2 and pinned_post_id in (select id from removed_post))
     select id from removed_post`,
    [id, session.user.id],
  );
  if (result.length === 0) return error("Post not found.", 404);
  return json({ ok: true });
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return error("Post not found.",404);
  const input = await readJson(request);
  if (!input || typeof input.body !== "string" || (input.expectedEditedAt !== undefined &&
      input.expectedEditedAt !== null && (typeof input.expectedEditedAt !== "string" || !Number.isFinite(Date.parse(input.expectedEditedAt))))) {
    return error("Invalid edit.",400);
  }
  const cleaned=cleanText(input.body,2001);
  if (cleaned.length > 2000)return error("Posts can be up to 2,000 characters.",400);
  const protectedBody=protectPublicLinks(cleaned);
  if(protectedBody.blocked)return error(PUBLIC_LINK_WARNING,422);
  const body=protectedBody.text;
  if (body.length > 2000) return error("Posts can be up to 2,000 characters.",400);
  if (publicationSafetyProblem(body)) return error("This post appears to violate the safety rules and cannot be published. Edit it to remove the objectionable material.",422);
  const maxMentions = isNewAccount(session.user) ? 10 : 20;
  if (extractMentions(body).length > maxMentions) return error(`Please mention no more than ${maxMentions} accounts in one post.`,400);
  const limited = await socialRateResponse(session.user,"post");
  if (limited) return limited;
  const result = await editPost(session.user,id,body,input.confirmPii===true,input.expectedEditedAt as string|null|undefined);
  if (result.error) return json({error:result.error,piiFlags:result.piiFlags??[]},result.status);
  return json({post:result.post});
}

// Native Android uses the same authenticated edit handler via POST; older HTTP
// transports may not support PATCH. There is no separate permission path.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return PATCH(request,context);
}
