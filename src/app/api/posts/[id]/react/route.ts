import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { getPost, toggleRelation } from "@/lib/social";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const { id } = await context.params;
  const body = await readJson(request);
  const action = body?.action;
  if (action !== "like" && action !== "boost" && action !== "bookmark") {
    return error("Unknown action.", 400);
  }
  const post = await getPost(session.user, id);
  if (!post || post.removed) return error("Post not found.", 404);
  const table = action === "like" ? "likes" : action === "boost" ? "boosts" : "bookmarks";
  const active = await toggleRelation(table, session.user.id, id);
  const updated = await getPost(session.user, id);
  return json({ active, post: updated });
}
