import { isAdminUser } from "./admin";
import { getSession, type SessionRecord } from "./auth";
import { assertCsrf, error } from "./http";
import { NextResponse } from "next/server";
import { ownAgePolicy } from "./age-policy";

export async function requireUser(
  request: Request,
  opts?: { mutate?: boolean; reportReviewer?: boolean; admin?: boolean; accountOnly?: boolean; youthFeed?: boolean },
): Promise<SessionRecord | NextResponse> {
  if (opts?.mutate) {
    const csrfError = assertCsrf(request);
    if (csrfError) return error(csrfError, 403);
  }
  const session = await getSession(request);
  if (!session) return error("Sign in to continue.", 401);
  const access = ownAgePolicy(session.user).access;
  if (access !== "normal" && !opts?.accountOnly && !(access === "teen" && opts?.youthFeed)) {
    return error("This feature is unavailable under your account’s safety settings.", 403);
  }
  if (opts?.reportReviewer && session.user.role !== "moderator" && !(await isAdminUser(session.user))) {
    return error("Moderator access required.", 403);
  }
  if (opts?.admin && !(await isAdminUser(session.user))) {
    return error("Admin access required.", 403);
  }
  return session;
}

export function isResponse(value: SessionRecord | NextResponse): value is NextResponse {
  return value instanceof NextResponse;
}
