import type { NextApiRequest, NextApiResponse } from "next";
import { isAdminUser } from "@/lib/admin";
import { getSession } from "@/lib/auth";
import { sqlOne, withTransaction } from "@/lib/db";
import { mediaRange } from "@/lib/media-range";
import { blockedEitherWay, canViewAuthor } from "@/lib/social";
import { readUpload } from "@/lib/uploads";
import { mediaReviewEnabled, mediaHeld, REVIEWABLE_MEDIA, type MediaReviewStatus } from "@/lib/media-review";
import { ageRestricted } from "@/lib/age-policy";

// The Node response preserves the byte counts Safari needs for MP4 range requests.
export const config = { api: { bodyParser: false, responseLimit: false } };

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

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
  if (ageRestricted(session.user)) return deny(response, 403);

  const { id } = request.query;
  if (typeof id !== "string" || !UUID.test(id)) return deny(response, 404);
  const attachment = await sqlOne<{ owner_id: string; mime: string; length: number; review_status: MediaReviewStatus }>(
    "select owner_id, mime, octet_length(bytes) as length, review_status from media where id = $1 and owner_id is not null and not safety_quarantined and not community_gif and not podcast_audio", [id],
  );
  if (!attachment) return deny(response, 404);
  // An explicit child-safety case never provides a report-media preview, even before a hold.
  const reportRef=request.query.report;
  if(typeof reportRef==="string"&&UUID.test(reportRef)&&await sqlOne("select 1 from reports where id=$1 and category='child_safety'",[reportRef]))return deny(response,404);

  // Explicit staff preview, separate from ordinary media access; never disclose private drafts.
  const reviewing = request.query.review === "1";
  if (reviewing) {
    if (!mediaReviewEnabled() || !["pending","unreviewed"].includes(attachment.review_status) ||
        (session.user.role !== "moderator" && !(await isAdminUser(session.user)))) return deny(response, 404);
    const eligible = await sqlOne(`select 1 from media m where m.id = $1 and ${REVIEWABLE_MEDIA}`, [id]);
    if (!eligible) return deny(response, 404);
  } else if (attachment.owner_id !== session.user.id) {
    if (mediaHeld(attachment.review_status)) {
      // Human report evidence still uses the existing post visibility checks below.
      const report = request.query.report;
      if (typeof report !== "string" || !UUID.test(report) ||
          (session.user.role !== "moderator" && !(await isAdminUser(session.user)))) return deny(response, 404);
      const evidence = await sqlOne(
        "select 1 from reports r join posts p on p.id=r.target_post_id where r.id=$1 and (p.media_id=$2 or exists(select 1 from post_photos pp where pp.post_id=p.id and pp.media_id=$2))",
        [report,id]);
      if (!evidence) return deny(response, 404);
    }
    const post = await sqlOne<{ id: string; author_id: string; hidden: boolean; removed: boolean; visibility: string; suspended: boolean }>(
      `select p.id, p.author_id, p.hidden, p.removed, u.visibility, u.suspended
       from posts p join users u on u.id = p.author_id
       where p.author_id=$2 and (p.media_id = $1 or exists(select 1 from post_photos pp where pp.post_id=p.id and pp.media_id=$1)) order by p.created_at desc limit 1`, [id,attachment.owner_id],
    );
    if (!post || post.removed) return deny(response, 404);
    if (await blockedEitherWay(session.user.id, post.author_id)) return deny(response, 404);
    const moderator = session.user.role === "moderator";
    const normallyVisible = (!(post.suspended || post.hidden) || moderator) &&
      await canViewAuthor(session.user, post.author_id, post.visibility);
    if (!normallyVisible) {
      // Owners can see restricted attachments only in the context of a report
      // about that exact post. Their normal feed/media access is unchanged.
      const report = request.query.report;
      if (typeof report !== "string" || !UUID.test(report) || !(await isAdminUser(session.user))) return deny(response, 404);
      const evidence = await sqlOne("select 1 from reports where id = $1 and target_post_id = $2", [report, post.id]);
      if (!evidence) return deny(response, 404);
    }
  }

  // Serialize actual serving against quarantine creation; a held row cannot expose bytes or even HEAD/Range metadata.
  return withTransaction(async query=>{
    const [current]=await query<{owner_id:string;mime:string;length:number;review_status:MediaReviewStatus}>(
      "select owner_id,mime,octet_length(bytes) as length,review_status from media where id=$1 and owner_id is not null and not safety_quarantined and not community_gif and not podcast_audio for share",[id]);
    if(!current||current.owner_id!==attachment.owner_id||current.review_status!==attachment.review_status||current.length!==attachment.length||current.mime!==attachment.mime)return deny(response,404);
    response.setHeader("Content-Type", current.mime);
    if(current.mime!=="video/mp4"){
    if (head) {
      response.setHeader("Content-Length", attachment.length);
      return response.status(200).end();
    }
    const disk = await readUpload(id);
    const saved = disk ? null : (await query<{ bytes: Uint8Array }>("select bytes from media where id = $1 and not safety_quarantined", [id]))[0];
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
  const stored=(await query<{bytes:Uint8Array}>(
    "select substring(bytes from $2::int for $3::int) as bytes from media where id=$1 and not safety_quarantined",[id,start+1,count]))[0];
  if (!stored || stored.bytes.byteLength !== count) return deny(response, 404);
  response.setHeader("Content-Length", count);
  if (range) response.setHeader("Content-Range", `bytes ${start}-${end}/${attachment.length}`);
  return response.status(range ? 206 : 200).end(Buffer.from(stored.bytes));
  });
}
