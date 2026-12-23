import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { isReaction } from "@/lib/reactions";
import { getPost, setPostReaction, toggleRelation } from "@/lib/social";
import { socialRateResponse } from "@/lib/social-abuse";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const body = await readJson(request);
  const action = body?.action;
  if (action !== "like" && action !== "boost" && action !== "bookmark" && action !== "reaction") {
    return error("Unknown action.", 400);
  }
  const post = await getPost(session.user, id);
  if (!post || post.removed) return error("Post not found.", 404);
  // Bookmarks are private. Explicitly removing a reaction is a safety-friendly
  // undo action and remains available even during a public interaction cooldown.
  if (action !== "bookmark" && !(action === "reaction" && body?.reaction === null)) {
    const limited = await socialRateResponse(session.user, "react", post.id);
    if (limited) return limited;
  }
  let active: boolean;
  if (action === "reaction") {
    const reaction = body?.reaction;
    if (reaction !== null && !isReaction(reaction)) return error("Unknown reaction.", 400);
    await setPostReaction(session.user.id, id, reaction);
    active = reaction !== null;
  } else {
    const table = action === "like" ? "likes" : action === "boost" ? "boosts" : "bookmarks";
    active = await toggleRelation(table, session.user.id, id);
  }
  const updated = await getPost(session.user, id);
  return json({ active, post: updated });
}
