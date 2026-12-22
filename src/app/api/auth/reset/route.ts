import { hashPassword, verifyPassword } from "@/lib/crypto";
import { sqlOne } from "@/lib/db";
import { assertSameOrigin, error, json, readJson } from "@/lib/http";
import { consumeEmailResetTokenAndSetPassword, emailResetAvailable, TOKEN_PATTERN } from "@/lib/password-reset";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";
import {
  consumeRecoveryCodeAndSetPassword,
  findMatchingRecoveryCode,
  normalizeRecoveryCode,
} from "@/lib/recovery";
import { cleanText, passwordProblem } from "@/lib/text";

const GENERIC_RESET_ERROR = "Those reset details did not match.";
const RESET_WINDOW_MS = 15 * 60_000;

export async function POST(request: Request) {
  const originError = assertSameOrigin(request);
  if (originError) return error(originError, 403);

  const ip = clientIp(request);
  if (await hitRateLimit(`reset-ip:${ip}`, 16, RESET_WINDOW_MS)) {
    return error("Too many reset attempts. Try again later.", 429);
  }

  const body = await readJson(request);
  if (!body) return error("Invalid request.", 400);

  const login = cleanText(body.login, 120).toLowerCase();
  const recoveryCode = normalizeRecoveryCode(body.recoveryCode);
  const token = typeof body.token === "string" ? body.token : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!token && await hitRateLimit(`reset-account:${login || "unknown"}`, 8, RESET_WINDOW_MS)) {
    return error("Too many reset attempts. Try again later.", 429);
  }

  const pw = passwordProblem(password);
  if (pw) return error(pw, 400);

  if (token) {
    if (!emailResetAvailable() || !TOKEN_PATTERN.test(token)) return error(GENERIC_RESET_ERROR, 401);
    const passwordHash = await hashPassword(password);
    if (!(await consumeEmailResetTokenAndSetPassword(token, passwordHash))) return error(GENERIC_RESET_ERROR, 401);
    return json({ ok: true, message: "Your password is updated. Sign in and generate new recovery codes in Privacy settings." });
  }

  if (!login || !recoveryCode) return error(GENERIC_RESET_ERROR, 401);

  const user = await sqlOne<{ id: string; password_hash: string }>(
    "select id, password_hash from users where handle = $1 or email = $1",
    [login],
  );
  if (!user) {
    await verifyPassword(recoveryCode, DUMMY_HASH);
    return error(GENERIC_RESET_ERROR, 401);
  }

  const codeId = await findMatchingRecoveryCode(user.id, recoveryCode);
  if (!codeId) return error(GENERIC_RESET_ERROR, 401);

  const passwordHash = await hashPassword(password);
  const consumed = await consumeRecoveryCodeAndSetPassword(user.id, codeId, passwordHash);
  if (!consumed) return error(GENERIC_RESET_ERROR, 401);

  return json({ ok: true, message: "Your password is updated. Sign in with the new password." });
}

const DUMMY_HASH =
  "scrypt$16384$8$1$WzND36t0vp9E+7g2cGR5xw==$Nlb1IZejvF15MQ45j35FYXQox8nGMoEJZqzcQtw4of3P21msa7mML/5ZmLcsUqceEZaToFZekd9CGao91YgfdQ==";
