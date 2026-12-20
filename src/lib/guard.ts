import { isAdminUser } from "./admin";
import { getSession, type SessionRecord } from "./auth";
import { assertCsrf, error } from "./http";
import { NextResponse } from "next/server";

export async function requireUser(
  request: Request,
  opts?: { mutate?: boolean; moderator?: boolean; admin?: boolean },
): Promise<SessionRecord | NextResponse> {
  if (opts?.mutate) {
    const csrfError = assertCsrf(request);
    if (csrfError) return error(csrfError, 403);
  }
  const session = await getSession(request);
  if (!session) return error("Sign in to continue.", 401);
  if (opts?.moderator && session.user.role !== "moderator") {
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
