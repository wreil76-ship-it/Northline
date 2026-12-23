import { requireUser, isResponse } from "@/lib/guard";
import { error, json, readJson } from "@/lib/http";
import { hitRateLimit } from "@/lib/rate-limit";
import { anyPush, clearPushPreferences, getPushPreferences, pushConfiguration, pushOptions, pushToken, setPushPreferences } from "@/lib/native-push";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const session = await requireUser(request);
  if (isResponse(session)) return session;
  const config = pushConfiguration();
  return json({ available: Boolean(config), environment: config?.environment ?? null, preferences: await getPushPreferences(session.sessionId) });
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true });
  if (isResponse(session)) return session;
  const input = await readJson(request);
  const preferences = pushOptions(input);
  if (!preferences || input?.memberId !== session.user.id) return error("Invalid notification settings.", 400);
  if (!anyPush(preferences)) {
    // Opt-out is available even if provider configuration is disabled.
    await clearPushPreferences(session.sessionId);
    return json({ ok: true });
  }
  if (await hitRateLimit(`push-settings:${session.user.id}`, 20, 60_000)) return error("Try again in a moment.", 429);
  const config = pushConfiguration();
  if (!config || input?.environment !== config.environment) return error("Push notifications aren’t available for this build yet.", 503);
  if (!pushToken(input.token)) return error("Invalid device registration.", 400);
  if (!await setPushPreferences(session.sessionId, session.user.id, input.token, preferences, config.environment)) {
    return error("This device couldn’t be registered. Sign out on the previous account and try again.", 409);
  }
  return json({ ok: true });
}
