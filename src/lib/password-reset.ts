import { hashToken, newToken } from "./crypto";
import { sql, sqlOne } from "./db";
import { mailConfigured, sendPasswordResetEmail } from "./mail";

const RESET_TOKEN_MS = 60 * 60 * 1000;

export function emailResetAvailable(): boolean {
  return mailConfigured();
}

export async function issueEmailResetToken(userId: string, email: string, origin: string): Promise<boolean> {
  if (!emailResetAvailable()) return false;
  const token = newToken();
  await sql("update password_reset_tokens set used_at = now() where user_id = $1 and used_at is null", [userId]);
  await sql(
    `insert into password_reset_tokens (user_id, token_hash, expires_at)
     values ($1, $2, now() + ($3 || ' milliseconds')::interval)`,
    [userId, hashToken(token), String(RESET_TOKEN_MS)],
  );
  const resetUrl = `${origin.replace(/\/$/, "")}/?reset=${encodeURIComponent(token)}`;
  return sendPasswordResetEmail(email, resetUrl);
}

export async function consumeEmailResetToken(token: string): Promise<string | null> {
  if (!emailResetAvailable() || !token) return null;
  const row = await sqlOne<{ id: string; user_id: string }>(
    `update password_reset_tokens
     set used_at = now()
     where token_hash = $1 and used_at is null and expires_at > now()
     returning id, user_id`,
    [hashToken(token)],
  );
  return row?.user_id ?? null;
}
