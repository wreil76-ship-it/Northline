import { dmInbox } from "@/lib/direct-messages";
import { dmTranslationEndpoint } from "@/lib/dm-translation";
import { isResponse, requireUser } from "@/lib/guard";
import { json } from "@/lib/http";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  return json({ conversations: await dmInbox(session.user.id), serverTranslation: Boolean(dmTranslationEndpoint()) });
}
