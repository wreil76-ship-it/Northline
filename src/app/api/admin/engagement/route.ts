import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";
import { engagementOverview } from "@/lib/engagement";

export async function GET(request: Request) {
  const session = await requireUser(request, { admin: true });
  if (isResponse(session)) return session;
  return json(await engagementOverview());
}
