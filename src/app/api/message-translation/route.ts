import { sqlOne } from "@/lib/db";
import { validDmId } from "@/lib/direct-messages";
import { dmTranslationEndpoint, translateDm } from "@/lib/dm-translation";
import { isDmLanguage } from "@/lib/dm-types";
import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  if (!validDmId(body?.id) || !isDmLanguage(body?.target) ||
      !(body.source === "auto" || isDmLanguage(body.source))) return error("Choose a supported language.", 400);
  const endpoint = dmTranslationEndpoint();
  if (!endpoint) return error("Translation is unavailable on this device.", 503);
  const viewer = session.user.id;
  if (await hitRateLimit(`dm-translation:${viewer}`, 12, 60_000)) return error("Too many translation requests. Try again shortly.", 429);
  const row = await sqlOne<{ body: string }>(
    `select d.body from direct_messages d
      join users peer on peer.id = case when d.sender_id = $2 then d.recipient_id else d.sender_id end
      where d.id = $1 and (d.recipient_id = $2 or d.sender_id = $2) and not d.safety_quarantined and not peer.suspended`, [body.id, viewer],
  );
  if (!row) return error("Message unavailable.", 404);
  if (body.source === body.target) return json({ text: row.body });
  try {
    const text = await translateDm(endpoint, row.body, body.source, body.target);
    if (text) return json({ text });
  } catch {
    // Do not log content, service responses or exception details.
  }
  return error("Could not translate this message. Try choosing the original language.", 502);
}
