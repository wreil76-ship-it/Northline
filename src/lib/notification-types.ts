import type { Reaction } from "./reactions";

export const NOTIFICATIONS_READ_EVENT = "giver:notifications-read";

export type Notification = {
  id: string;
  kind: "reaction" | "reply" | "mention" | "boost";
  postId: string;
  reaction: Reaction | null;
  handle: string;
  displayName: string;
  founderBadge?: boolean;
  avatarColor: string;
  avatarUrl: string | null;
  createdAt: string;
  unread: boolean;
};

export type NotificationInbox = { items: Notification[]; through: string };
