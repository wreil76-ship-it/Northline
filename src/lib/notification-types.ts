import type { Reaction } from "./reactions";

export const NOTIFICATIONS_READ_EVENT = "giver:notifications-read";
export const NOTIFICATIONS_CHANGED_EVENT = "giver:notifications-changed";

export type Notification = {
  id: string;
  kind: "reaction" | "reply" | "mention" | "boost" | "follower" | "radar" | "approval" | "review_needed";
  readToken?: string;
  moderationType?: "gif" | "meme" | "context_note";
  // Followers are account activity, not a post.
  postId: string | null;
  // Additive label only for a currently visible Cabin reply; existing clients
  // retain the same reply kind and exact conversation post ID.
  cabinName?: string;
  reaction: Reaction | null;
  handle: string;
  displayName: string;
  founderBadge?: boolean;
  avatarColor: string;
  avatarUrl: string | null;
  // Present only when current actor visibility allows opening their profile.
  actorProfile?: { id: string; handle: string; displayName: string; founderBadge?: boolean; avatarColor: string; avatarUrl: string | null; followStatus?: "accepted" | "pending" | null } | null;
  createdAt: string;
  unread: boolean;
};

export type NotificationInbox = { items: Notification[]; through: string };
