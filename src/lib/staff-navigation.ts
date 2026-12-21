type StaffIdentity = { role: string; isAdmin?: boolean } | null | undefined;

export function canReviewReports(member: StaffIdentity) {
  return member?.role === "moderator" || member?.isAdmin === true;
}

export const canReviewContext = canReviewReports;

export function mobileModeratorLink(member: StaffIdentity) {
  return canReviewReports(member) ? "/moderation" : null;
}
