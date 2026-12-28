import {withTransaction} from "@/lib/db";
import {lockChildSafetyHoldGate} from "@/lib/child-safety-holds";
import { mediaReviewEnabled } from "@/lib/media-review";
import { requireUser, isResponse } from "@/lib/guard";
import { error, json } from "@/lib/http";
import {lockedMediaStorageWouldExceed} from "@/lib/media-capacity";
import { hitRateLimit } from "@/lib/rate-limit";
import { encodeVideo, VideoInputError } from "@/lib/videos";

export const runtime = "nodejs";
const cache = globalThis as typeof globalThis & { giverVideoBusy?: boolean };

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  // The site's single VM handles only one parse/encode at a time.
  if (cache.giverVideoBusy) return error("Another clip is processing. Try again in a moment.", 503);
  cache.giverVideoBusy = true;
  try {
    if (await hitRateLimit(`video:${session.user.id}`, 10, 60 * 60 * 1000)) {
      return error("Video upload limit reached. Try again later.", 429);
    }
    // Clean up old clips that were uploaded but never published.
    await withTransaction(async query=>{await lockChildSafetyHoldGate(query);await query(`delete from media m where m.mime = 'video/mp4' and not m.safety_quarantined and m.created_at < now() - interval '2 days'
       and not exists (select 1 from posts p where p.media_id = m.id)`);});
    const processed = await encodeVideo(request);
    const saved=await withTransaction(async query=>{
      await lockChildSafetyHoldGate(query);
      const [owner]=await query("select id from users where id=$1 and not suspended for update",[session.user.id]);
      if(!owner)return {id:null,full:false};
      if(await lockedMediaStorageWouldExceed(query,processed.output.length))return {id:null,full:true};
      const [row]=await query<{id:string}>(`insert into media(owner_id,mime,bytes,width,height,metadata_stripped,review_status)
        values($1,'video/mp4',$2,$3,$4,true,$5) returning id`,[session.user.id,processed.output,processed.width,processed.height,mediaReviewEnabled()?"pending":"unreviewed"]);
      return {id:row?.id??null,full:false};
    });
    if(saved.full)return error("Media storage is full. Try again later.",507);
    return saved.id?json({id:saved.id,mediaKind:"video"},201):error("Could not save the video.",500);
  } catch (err) {
    if (err instanceof VideoInputError) return error(err.message, err.status);
    return error("Could not save the video. Try again shortly.", 500);
  } finally {
    cache.giverVideoBusy = false;
  }
}
