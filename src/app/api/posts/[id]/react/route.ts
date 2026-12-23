import { isResponse, requireUser } from "@/lib/guard";
import { sql } from "@/lib/db";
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
    if (limited) {
      // The legacy like/boost actions are toggles. Even while adding public
      // engagement is rate limited, an existing relation may be removed.
      // A conditional DELETE cannot accidentally re-add it under contention.
      if (action === "like" || action === "boost") {
        const table = action === "like" ? "likes" : "boosts";
        const removed = await sql(`delete from ${table} where user_id = $1 and post_id = $2 returning user_id`,
          [session.user.id, id]);
        if (removed.length) return json({ active: false, post: await getPost(session.user, id) });
      }
      return limited;
    }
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
