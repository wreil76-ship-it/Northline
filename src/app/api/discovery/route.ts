import { isResponse, requireUser } from "@/lib/guard";
import { error, json } from "@/lib/http";
import { canadianDiscovery, canadianTopic } from "@/lib/social";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const params = new URL(request.url).searchParams;
  if (!params.has("topic")) return json(await canadianDiscovery(session.user));
  const values = params.getAll("topic");
  const tag = values[0]?.toLowerCase();
  if (values.length !== 1 || !tag || !/^[\p{L}\p{N}_]{1,40}$/u.test(tag)) {
    return error("Choose a valid topic.", 400);
  }
  return json({ posts: await canadianTopic(session.user, tag) });
}
