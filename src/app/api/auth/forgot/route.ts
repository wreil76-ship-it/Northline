import { after } from "next/server";
import { hashToken } from "@/lib/crypto";
import { assertSameOrigin, error, json, readJson } from "@/lib/http";
import { emailResetAvailable, issueEmailResetToken } from "@/lib/password-reset";
import { clientIp, hitRateLimit } from "@/lib/rate-limit";
import { isValidEmail } from "@/lib/text";

const MESSAGE = "If an eligible account uses that address and delivery succeeds, a reset link will arrive shortly. Check your junk folder. If you cannot receive it, use a saved recovery code.";

export async function GET() {
  return json({ available: emailResetAvailable() });
}

export async function POST(request: Request) {
  const originError = assertSameOrigin(request);
  if (originError) return error(originError, 403);
  if (!emailResetAvailable()) return error("Email recovery isn't available right now. Use a saved recovery code.", 503);
  if (await hitRateLimit(`email-reset-ip:${clientIp(request)}`, 10, 60 * 60_000)) {
    return error("Too many reset requests. Try again later.", 429);
  }
  const body = await readJson(request);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isValidEmail(email)) return error("Enter the email address you used to create your account.", 400);
  // Equivalent response even for unknown, suspended, or throttled recipients.
  // The lookup and delivery happen after the response, avoiding mail-provider
  // latency as an account-enumeration signal. No account identifiers are returned.
  if (!(await hitRateLimit(`email-reset-account:${hashToken(email)}`, 3, 60 * 60_000))) {
    after(async () => { try { await issueEmailResetToken(email); } catch { /* no sensitive logging */ } });
  }
  return json({ ok: true, message: MESSAGE });
}
