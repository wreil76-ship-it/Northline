import { requireUser, isResponse } from "@/lib/guard";
import { json, error, readJson } from "@/lib/http";
import { withTransaction } from "@/lib/db";
import { cleanText } from "@/lib/text";
import { mediaReviewEnabled, REVIEWABLE_MEDIA } from "@/lib/media-review";

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export async function POST(request: Request, context: {params:Promise<{id:string}>}) {
  const session = await requireUser(request,{mutate:true,reportReviewer:true});
  if (isResponse(session)) return session;
  if (!mediaReviewEnabled()) return error("Media review is not enabled.",404);
  const {id} = await context.params;
  if (!UUID.test(id)) return error("Attachment not found.",404);
  const body = await readJson(request);
  const status = body?.action === "approve" ? "approved" : body?.action === "reject" ? "rejected" : null;
  const note = cleanText(body?.note,500);
  if (!status || body?.confirm !== true || (status === "rejected" && note.length < 4)) return error("Confirm your decision and provide a reason when rejecting.",400);
  return withTransaction(async query=>{
    const [media] = await query<{owner_id:string;review_status:string}>(
      `select m.owner_id,m.review_status from media m where m.id=$1 and ${REVIEWABLE_MEDIA} for update of m`,[id]);
    if (!media) return error("Attachment no longer available.",404);
    if (media.owner_id === session.user.id) return error("Another moderator must review your uploads.",403);
    if (!["pending","unreviewed"].includes(media.review_status)) return error("This attachment already has a decision.",409);
    await query("update media set review_status=$2,reviewed_by=$3,reviewed_at=now(),review_note=$4 where id=$1",
      [id,status,session.user.id,note || null]);
    return json({ok:true,status});
  });
}
