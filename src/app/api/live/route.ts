import { requireUser, isResponse } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { LiveError, liveAction, liveConfig, liveStatus } from "@/lib/live-rehearsal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const config = liveConfig(request);
  if (!config) return json({ available: false });
  try { return json(await liveStatus(session, config)); }
  catch (e) { return e instanceof LiveError ? error(e.message, e.status) : error("Rehearsal unavailable.", 503); }
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const config = liveConfig(request);
  if (!config) return error("Live is unavailable.", 503);
  const body = await readJson(request);
  // Stop and revoke must not be blocked by ordinary member activity.
  if (body?.action !== "stop" && body?.action !== "revoke" &&
      await hitRateLimit(`live-rehearsal:${session.user.id}`, 30, 60_000)) return error("Please try again shortly.", 429);
  try { return json(await liveAction(session, config, body)); }
  catch (e) { return e instanceof LiveError ? error(e.message, e.status) : error("Rehearsal unavailable.", 503); }
}
