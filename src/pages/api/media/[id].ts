import type { NextApiRequest, NextApiResponse } from "next";
import { getSession } from "@/lib/auth";
import { sqlOne } from "@/lib/db";
import { mediaRange } from "@/lib/media-range";
import { blockedEitherWay, canViewAuthor } from "@/lib/social";
import { readUpload } from "@/lib/uploads";

// The Node response preserves the byte counts Safari needs for MP4 range requests.
export const config = { api: { bodyParser: false, responseLimit: false } };

function deny(response: NextApiResponse, status: number) {
  response.status(status).end();
}

export default async function media(request: NextApiRequest, response: NextApiResponse) {
  response.setHeader("Cache-Control", "private, no-store, no-transform");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    return deny(response, 405);
  }
  const head = request.method === "HEAD";
  const session = await getSession(new Request("http://localhost", { headers: { cookie: request.headers.cookie ?? "" } }));
  if (!session) return deny(response, 401);

  const { id } = request.query;
  if (typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return deny(response, 404);
  const attachment = await sqlOne<{ owner_id: string; mime: string; length: number }>(
    "select owner_id, mime, octet_length(bytes) as length from media where id = $1", [id],
  );
  if (!attachment) return deny(response, 404);

  if (attachment.owner_id !== session.user.id) {
    const post = await sqlOne<{ author_id: string; hidden: boolean; removed: boolean; visibility: string; suspended: boolean }>(
      `select p.author_id, p.hidden, p.removed, u.visibility, u.suspended
       from posts p join users u on u.id = p.author_id
       where p.media_id = $1 order by p.created_at desc limit 1`, [id],
    );
    if (!post || post.removed) return deny(response, 404);
    if ((post.suspended || post.hidden) && session.user.role !== "moderator") return deny(response, 404);
    if (await blockedEitherWay(session.user.id, post.author_id)) return deny(response, 404);
    if (!(await canViewAuthor(session.user, post.author_id, post.visibility))) return deny(response, 404);
  }

  response.setHeader("Content-Type", attachment.mime);
  if (attachment.mime !== "video/mp4") {
    if (head) {
      response.setHeader("Content-Length", attachment.length);
      return response.status(200).end();
    }
    const disk = await readUpload(id);
    const saved = disk ? null : await sqlOne<{ bytes: Uint8Array }>("select bytes from media where id = $1", [id]);
    const bytes = disk ?? saved?.bytes;
    if (!bytes) return deny(response, 404);
    response.setHeader("Content-Length", bytes.byteLength);
    return response.status(200).end(Buffer.from(bytes));
  }

  response.setHeader("Accept-Ranges", "bytes");
  const range = head ? null : mediaRange(request.headers.range ?? null, attachment.length);
  if (range === "invalid") {
    response.setHeader("Content-Range", `bytes */${attachment.length}`);
    return response.status(416).end();
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? attachment.length - 1;
  const count = end - start + 1;
  if (head) {
    response.setHeader("Content-Length", count);
    return response.status(200).end();
  }
  const stored = await sqlOne<{ bytes: Uint8Array }>(
    "select substring(bytes from $2::int for $3::int) as bytes from media where id = $1",
    [id, start + 1, count],
  );
  if (!stored || stored.bytes.byteLength !== count) return deny(response, 404);
  response.setHeader("Content-Length", count);
  if (range) response.setHeader("Content-Range", `bytes ${start}-${end}/${attachment.length}`);
  return response.status(range ? 206 : 200).end(Buffer.from(stored.bytes));
}
