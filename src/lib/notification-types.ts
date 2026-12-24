import type { Reaction } from "./reactions";

export const NOTIFICATIONS_READ_EVENT = "giver:notifications-read";

export type Notification = {
  id: string;
  kind: "reaction" | "reply" | "mention" | "boost" | "follower" | "radar";
  // Followers are account activity, not a post.
  postId: string | null;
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
