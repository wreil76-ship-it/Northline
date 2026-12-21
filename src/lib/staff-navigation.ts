type StaffIdentity = { role: string; isAdmin?: boolean } | null | undefined;

export function canReviewContext(member: StaffIdentity) {
  return member?.role === "moderator" || member?.isAdmin === true;
}

export function mobileModeratorLink(member: StaffIdentity) {
  if (member?.role === "moderator") return "/moderation";
  if (member?.isAdmin) return "/context-review";
  return null;
}
