import { publicAgeSql } from "./age-policy";

// No public rollout without an explicit, separately approved setting.
export function mediaReviewEnabled() {
  return process.env.GIVER_MEDIA_REVIEW_ENABLED === "1";
}
export type MediaReviewStatus = "unreviewed" | "pending" | "approved" | "rejected";
export function mediaHeld(status: MediaReviewStatus | null | undefined) {
  return status !== "approved" && (mediaReviewEnabled() || status === "pending" || status === "rejected");
}
// Detached uploads stay private and are not in the human queue.
export const REVIEWABLE_MEDIA = `not m.safety_quarantined and not m.community_gif and not m.podcast_audio and
  exists(select 1 from users owner
    where owner.id = m.owner_id and owner.suspended = false and ${publicAgeSql("owner")} and
      (owner.avatar_id = m.id or exists(
        select 1 from posts p where (p.media_id = m.id or exists(select 1 from post_photos pp where pp.post_id=p.id and pp.media_id=m.id)) and p.author_id = owner.id
          and not p.hidden and not p.removed
      )))
`;
