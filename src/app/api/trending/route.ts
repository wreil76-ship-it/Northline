import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";
import { trending } from "@/lib/social";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const tags = await trending(session.user);
  return json({ tags: tags.map((t) => ({ tag: t.tag, uses: Number(t.uses) })) });
}
