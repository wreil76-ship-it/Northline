import { isResponse, requireUser } from "@/lib/guard";
import { sql, sqlOne } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { cleanText } from "@/lib/text";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const rows = await sql<{ id: string; phrase: string }>(
    "select id, phrase from muted_keywords where user_id = $1 order by created_at desc",
    [session.user.id],
  );
  return json({ keywords: rows });
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  const phrase = cleanText(body?.phrase, 40).toLowerCase();
  if (phrase.length < 2) return error("Enter a word or phrase to mute.", 400);
  const count = await sqlOne<{ n: string }>("select count(*)::text as n from muted_keywords where user_id = $1", [
    session.user.id,
  ]);
  if (Number(count?.n ?? 0) >= 50) return error("You can mute up to 50 phrases.", 400);
  await sql(
    "insert into muted_keywords (user_id, phrase) values ($1, $2) on conflict do nothing",
    [session.user.id, phrase],
  );
  return json({ ok: true });
}

export async function DELETE(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return error("Missing keyword.", 400);
  await sql("delete from muted_keywords where id = $1 and user_id = $2", [id, session.user.id]);
  return json({ ok: true });
}
