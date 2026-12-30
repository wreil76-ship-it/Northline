import { isResponse, requireUser } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { isNewAccount, socialRateResponse } from "@/lib/social-abuse";
import { createPost } from "@/lib/social";
import { scheduleNativePush, scheduleRadarPush } from "@/lib/native-push";
import { publicationSafetyProblem } from "@/lib/publication-safety";
import { cleanText, extractMentions } from "@/lib/text";
import {protectPublicLinks,PUBLIC_LINK_WARNING} from "@/lib/public-link-privacy";

export async function publishPostRequest(request: Request, cabinId?: string) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const limited = await socialRateResponse(session.user, "post");
  if (limited) return limited;
  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);
  const protectedBody=protectPublicLinks(cleanText(body.body,2000));
  if(protectedBody.blocked)return error(PUBLIC_LINK_WARNING,422);
  const postBody=protectedBody.text;
  if (publicationSafetyProblem(postBody)) {
    return error("This post appears to violate the safety rules and cannot be published. Edit it to remove the objectionable material. To report abuse, use the Report control.", 422);
  }
  const maxMentions = isNewAccount(session.user) ? 10 : 20;
  if (extractMentions(postBody).length > maxMentions) {
    return error(`Please mention no more than ${maxMentions} accounts in one post.`, 400);
  }
  const replyControl =
    body.replyControl === "following" || body.replyControl === "mentioned" || body.replyControl === "everyone"
      ? body.replyControl
      : session.user.reply_policy;
  const result = await createPost({
    author: session.user,
    body: postBody,
    replyToId: typeof body.replyToId === "string" ? body.replyToId : null,
    quoteOfId: typeof body.quoteOfId === "string" ? body.quoteOfId : null,
    replyControl,
    photoIds: body.photoIds,
    cabinId: cabinId ?? body.cabinId,
    mediaId: typeof body.mediaId === "string" ? body.mediaId : null,
    giphyId: body.giphyId,
    communityGifId:body.communityGifId,
    communityMemeId:body.communityMemeId,
    confirmPii: body.confirmPii === true,
  });
  if (result.error) return json({ error: result.error, piiFlags: result.piiFlags ?? [] }, result.status);
  if (result.post?.replyToId) scheduleNativePush({ kind: "reply", id: result.post.id });
  else if (result.post && !result.post.hidden && !result.post.removed) scheduleRadarPush(result.post.id);
  return json({ post: result.post }, 201);
}
