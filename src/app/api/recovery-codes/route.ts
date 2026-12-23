import { isResponse, requireUser } from "@/lib/guard";
import { verifyPassword } from "@/lib/crypto";
import { sqlOne } from "@/lib/db";
import { error, json, readJson } from "@/lib/http";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";
import {
  generateRecoveryCodes,
  hashRecoveryCodes,
  replaceRecoveryCodes,
  unusedRecoveryCodeCount,
} from "@/lib/recovery";

export async function GET(request: Request) {
  const session = await requireUser(request, { accountOnly: true });
  if (isResponse(session)) return session;
  return json({ unused: await unusedRecoveryCodeCount(session.user.id) });
}

export async function POST(request: Request) {
  const session = await requireUser(request, { mutate: true, accountOnly: true });
  if (isResponse(session)) return session;

  if (
    (await hitRateLimit(`recovery-regen-ip:${clientIp(request)}`, 5, 15 * 60_000)) ||
    (await hitRateLimit(`recovery-regen:${session.user.id}`, 5, 15 * 60_000))
  ) {
    return error("Too many recovery code requests. Try again later.", 429);
  }

  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) return error("Enter your current password.", 400);

  const row = await sqlOne<{ password_hash: string }>("select password_hash from users where id = $1", [
    session.user.id,
  ]);
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return error("That password did not match.", 401);
  }

  const recoveryCodes = generateRecoveryCodes();
  if (!(await replaceRecoveryCodes(session.user.id, row.password_hash, await hashRecoveryCodes(recoveryCodes)))) {
    return error("Your password changed. Sign in again.", 401);
  }
  return json({ recoveryCodes, unused: recoveryCodes.length });
}
