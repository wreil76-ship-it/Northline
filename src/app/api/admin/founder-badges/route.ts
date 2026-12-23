import { isResponse, requireUser } from "@/lib/guard";
import { sqlOne, withTransaction } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { FOUNDER_CONFIRMATION, FOUNDER_LIMIT, activateFounderCohort } from "@/lib/founder-badges";
import { isValidHandle } from "@/lib/text";

export async function GET(request: Request) {
  const session = await requireUser(request, { admin: true });
  if (isResponse(session)) return session;
  const state = await sqlOne<{ initialized: boolean; slots_claimed: number }>(
    "select initialized, slots_claimed from founder_badge_state where singleton"
  );
  if (!state) return error("Founder cohort unavailable.", 503);
  return json({ initialized: state.initialized, slotsClaimed: state.slots_claimed, available: FOUNDER_LIMIT - state.slots_claimed });
}

export async function POST(request: Request) {
  const session = await requireUser(request, { admin: true, mutate: true });
  if (isResponse(session)) return session;
  const body = await readJson(request);
  if (body?.confirm !== FOUNDER_CONFIRMATION || body?.cohort !== "existing-members-at-activation") {
    return error("Confirm the one-time current-member founder cohort.", 400);
  }
  const handles = body.excludeHandles;
  if (!Array.isArray(handles) || handles.length > 20 ||
      !handles.every((handle) => typeof handle === "string" && handle === handle.toLowerCase() && isValidHandle(handle)) ||
      new Set(handles).size !== handles.length || handles.includes(session.user.handle)) {
    return error("Enter distinct exact handles for known test accounts only; do not exclude your own account.", 400);
  }
  const result = await withTransaction((query) => activateFounderCohort(query, handles));
  if (result.status === "already") return error("The founder cohort is already activated and cannot be reassigned.", 409);
  if (result.status === "missing") return error("At least one excluded test handle does not exist. Nothing was activated.", 400);
  return json({ initialized: true, slotsClaimed: result.slotsClaimed, available: result.available });
}
