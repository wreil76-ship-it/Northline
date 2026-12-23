import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { avatarUrl } from "@/lib/avatar-url";
import { followList, MAX_FOLLOW_PAGES } from "@/lib/follow-lists";
import { normalizeHandle } from "@/lib/text";

export async function GET(request: Request, context: { params: Promise<{ handle: string; list: string }> }) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const { handle, list } = await context.params;
  if (list !== "following" && list !== "followers") return error("List not found.", 404);
  const pages = new URL(request.url).searchParams.getAll("page");
  const page = pages.length === 0 ? 1 : Number(pages[0]);
  if (pages.length > 1 || !Number.isInteger(page) || page < 1 || page > MAX_FOLLOW_PAGES) return error("List not found.", 404);
  const result = await followList(session.user, normalizeHandle(handle), list, page);
  if (!result) return error("List not found.", 404);
  return json({
    members: result.members.map(member => ({
      id: member.id, handle: member.handle, displayName: member.display_name, founderBadge: Boolean(member.founder_badge),
      avatarColor: member.avatar_color, avatarUrl: avatarUrl(member.handle, member.avatar_id),
    })),
    page, hasNext: result.hasNext,
  });
}
