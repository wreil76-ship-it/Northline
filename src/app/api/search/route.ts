import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";
import { searchAll } from "@/lib/social";
import { cleanText } from "@/lib/text";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const q = cleanText(new URL(request.url).searchParams.get("q"), 80);
  if (q.length < 1) return json({ people: [], posts: [] });
  return json(await searchAll(session.user, q));
}
