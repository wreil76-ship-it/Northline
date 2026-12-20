import { isResponse, requireUser } from "@/lib/guard";
import { json, readJson } from "@/lib/http";
import { detectPii } from "@/lib/pii";
import { cleanText } from "@/lib/text";

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  const text = cleanText(body?.body, 2000);
  return json({ flags: detectPii(text) });
}
