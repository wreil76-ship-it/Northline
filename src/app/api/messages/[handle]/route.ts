import { sql, withTransaction } from "@/lib/db";
import { allowedToReceive, dmHandle, dmPeer, dmPerson, validDmId } from "@/lib/direct-messages";
import { dmTranslationEndpoint } from "@/lib/dm-translation";
import { DM_MAX, type DirectMessage } from "@/lib/dm-types";
import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { socialRateResponse } from "@/lib/social-abuse";
import { scheduleNativePush } from "@/lib/native-push";
import { cleanText } from "@/lib/text";

type Context = { params: Promise<{ handle: string }> };
export async function GET(request: Request, context: Context) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const viewer = session.user.id;
  const peer = await dmPeer(viewer, dmHandle((await context.params).handle));
  if (!peer) return error("Conversation unavailable.", 404);
  const before = new URL(request.url).searchParams.get("before");
  if (before !== null && !validDmId(before)) return error("Invalid message cursor.", 400);
  const messages = await sql<DirectMessage>(
    `with conversation as (
       select id, body, sender_id, created_at, unread from direct_messages
       where not safety_quarantined and ((sender_id = $1 and recipient_id = $2) or (sender_id = $2 and recipient_id = $1))
     )
     select id, body, (sender_id = $1) as outgoing, (sender_id <> $1 and unread) as unread, created_at as "createdAt"
       from conversation
       where $3::uuid is null or (created_at, id) < (select created_at, id from conversation where id = $3::uuid)
       order by created_at desc, id desc limit 41`,
    [viewer, peer.id, before],
  );
  return json({ person: dmPerson(peer), canSend: peer.can_send, serverTranslation: Boolean(dmTranslationEndpoint()),
    older: messages.length > 40, messages: messages.slice(0, 40).reverse() });
}

export async function PATCH(request: Request, context: Context) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const viewer = session.user.id;
  const input = await readJson(request);
  if (!validDmId(input?.through)) return error("Invalid message reference.", 400);
  const peer = await dmPeer(viewer, dmHandle((await context.params).handle));
  if (!peer) return error("Conversation unavailable.", 404);
  // The marker must be an incoming message in this exact conversation. A
  // message that arrives after the loaded marker stays unread.
  await sql(
    `update direct_messages d set unread = false
     where d.recipient_id = $1 and d.sender_id = $2 and d.unread and not d.safety_quarantined
       and (d.created_at, d.id) <= (
         select created_at, id from direct_messages
         where id = $3 and recipient_id = $1 and sender_id = $2 and not safety_quarantined
       )`,
    [viewer, peer.id, input.through],
  );
  return json({ ok: true });
}

export async function POST(request: Request, context: Context) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const viewer = session.user.id;
  const limited = await socialRateResponse(session.user, "dm");
  if (limited) return limited;
  const input = await readJson(request);
  if (typeof input?.body !== "string" || input.body.length > DM_MAX) return error("Use 1 to 2,000 characters.", 400);
  const body = cleanText(input.body, DM_MAX);
  if (!body) return error("Write a message first.", 400);
  const peer = await dmPeer(viewer, dmHandle((await context.params).handle));
  if (!peer) return error("Conversation unavailable.", 404);
  const message = await withTransaction(async (query) => {
    // Serialize against account setting changes and blocking. Lock in a stable order.
    await query("select id from users where id in ($1, $2) order by id for update", [viewer, peer.id]);
    const rows = await query<DirectMessage>(
      `insert into direct_messages(sender_id, recipient_id, body)
       select $1, u.id, $3 from users u
       where u.id = $2 and not u.suspended and u.id <> $1
         and exists(select 1 from users sender where sender.id = $1 and not sender.suspended)
         and ${allowedToReceive("$1", "u")}
       returning id, body, true as outgoing, created_at as "createdAt"`,
      [viewer, peer.id, body],
    );
    return rows[0];
  });
  if (message) scheduleNativePush({ kind: "dm", id: message.id });
  return message ? json({ message }, 201) : error("This account isn’t accepting messages from you.", 403);
}
