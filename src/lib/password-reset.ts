import { hashToken, newToken } from "./crypto";
import { sql, withTransaction } from "./db";
import { mailConfigured, sendPasswordResetEmail } from "./mail";
import { SITE_ORIGIN } from "./public-pages";

const RESET_TOKEN_MS = 30 * 60_000;
const SEND_COOLDOWN_MS = 2 * 60_000;
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function emailResetAvailable(): boolean {
  return mailConfigured();
}

// Only the stored account address can receive a link. No user-provided
// redirect URL or alternative destination is accepted.
export async function issueEmailResetToken(email: string): Promise<void> {
  if (!emailResetAvailable()) return;
  const token = newToken();
  const tokenHash = hashToken(token);
  const destination = await withTransaction(async (query) => {
    const [user] = await query<{ id: string; email: string }>(
      "select id, email from users where email = $1 and suspended = false for update", [email],
    );
    if (!user) return null;
    const recent = await query(
      "select id from password_reset_tokens where user_id = $1 and created_at > $2 limit 1",
      [user.id, new Date(Date.now() - SEND_COOLDOWN_MS).toISOString()],
    );
    if (recent.length) return null;
    await query(
      "delete from password_reset_tokens where user_id = $1 and expires_at <= now()",
      [user.id],
    );
    await query(
      `insert into password_reset_tokens (user_id, token_hash, email_hash, expires_at)
       values ($1, $2, $3, $4)`,
      [user.id, tokenHash, hashToken(user.email), new Date(Date.now() + RESET_TOKEN_MS).toISOString()],
    );
    return user.email;
  });
  if (!destination) return;
  // A fragment is never sent in the HTTP request or Referer. The reset page
  // removes it from browser history and submits it only via a POST body.
  const resetUrl = `${SITE_ORIGIN}/reset-password#token=${encodeURIComponent(token)}`;
  if (!(await sendPasswordResetEmail(destination, resetUrl))) {
    await sql("update password_reset_tokens set used_at = now() where token_hash = $1 and used_at is null", [tokenHash]);
  }
}

// All transitions affecting password/session/recovery credentials take the
// user row lock first. Any competing reset is prevented from replaying a token.
export async function consumeEmailResetTokenAndSetPassword(token: string, passwordHash: string): Promise<boolean> {
  if (!emailResetAvailable() || !TOKEN_PATTERN.test(token)) return false;
  const tokenHash = hashToken(token);
  return withTransaction(async (query) => {
    const [candidate] = await query<{ user_id: string }>(
      "select user_id from password_reset_tokens where token_hash = $1 and used_at is null and expires_at > now()",
      [tokenHash],
    );
    if (!candidate) return false;
    const [user] = await query<{ email: string }>(
      "select email from users where id = $1 and suspended = false for update", [candidate.user_id],
    );
    if (!user) return false;
    const consumed = await query<{ id: string }>(
      `update password_reset_tokens set used_at = now()
       where token_hash = $1 and user_id = $2 and email_hash = $3 and used_at is null and expires_at > now()
       returning id`, [tokenHash, candidate.user_id, hashToken(user.email)],
    );
    if (!consumed.length) return false;
    await query("update users set password_hash = $2 where id = $1", [candidate.user_id, passwordHash]);
    await query("update sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [candidate.user_id]);
    await query("update recovery_codes set used_at = now() where user_id = $1 and used_at is null", [candidate.user_id]);
    await query("update password_reset_tokens set used_at = now() where user_id = $1 and used_at is null", [candidate.user_id]);
    return true;
  });
}
