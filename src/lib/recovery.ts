import { randomBytes } from "node:crypto";
import { hashPassword, verifyPassword } from "./crypto";
import { sql, withTransaction, type SqlQuery } from "./db";
import { cleanText } from "./text";

export const RECOVERY_CODE_COUNT = 8;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 12;

export function normalizeRecoveryCode(value: unknown): string {
  return cleanText(value, 40).toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatRecoveryCode(normalized: string): string {
  return `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}-${normalized.slice(8, 12)}`;
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    const bytes = randomBytes(CODE_LENGTH);
    let raw = "";
    for (let i = 0; i < CODE_LENGTH; i += 1) {
      raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    codes.add(formatRecoveryCode(raw));
  }
  return [...codes];
}

export async function hashRecoveryCodes(codes: string[]): Promise<string[]> {
  return Promise.all(codes.map((code) => hashPassword(normalizeRecoveryCode(code))));
}

export async function insertRecoveryCodes(
  userId: string,
  hashes: string[],
  query: SqlQuery = sql,
): Promise<void> {
  for (const hash of hashes) {
    await query("insert into recovery_codes (user_id, code_hash) values ($1, $2)", [userId, hash]);
  }
}

export async function replaceRecoveryCodes(userId: string, hashes: string[]): Promise<void> {
  await withTransaction(async (query) => {
    await query("delete from recovery_codes where user_id = $1", [userId]);
    await insertRecoveryCodes(userId, hashes, query);
  });
}

export async function unusedRecoveryCodeCount(userId: string): Promise<number> {
  const row = await sql<{ n: string }>(
    "select count(*)::text as n from recovery_codes where user_id = $1 and used_at is null",
    [userId],
  );
  return Number(row[0]?.n ?? 0);
}

export async function findMatchingRecoveryCode(
  userId: string,
  submitted: string,
): Promise<string | null> {
  const normalized = normalizeRecoveryCode(submitted);
  if (normalized.length !== CODE_LENGTH) {
    await verifyPassword(normalized || "invalid", DUMMY_HASH);
    return null;
  }
  const rows = await sql<{ id: string; code_hash: string }>(
    "select id, code_hash from recovery_codes where user_id = $1 and used_at is null",
    [userId],
  );
  let matched: string | null = null;
  for (const row of rows) {
    if (await verifyPassword(normalized, row.code_hash)) matched = row.id;
  }
  if (rows.length === 0) {
    await verifyPassword(normalized, DUMMY_HASH);
  }
  return matched;
}

export async function setPasswordAndRevokeSessions(userId: string, passwordHash: string): Promise<void> {
  await withTransaction(async (query) => {
    await query("update users set password_hash = $2 where id = $1", [userId, passwordHash]);
    await query("update sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [userId]);
    await query(
      "update password_reset_tokens set used_at = now() where user_id = $1 and used_at is null",
      [userId],
    );
  });
}

export async function consumeRecoveryCodeAndSetPassword(
  userId: string,
  codeId: string,
  passwordHash: string,
): Promise<boolean> {
  return withTransaction(async (query) => {
    const consumed = await query<{ id: string }>(
      `update recovery_codes
       set used_at = now()
       where id = $1 and user_id = $2 and used_at is null
       returning id`,
      [codeId, userId],
    );
    if (consumed.length === 0) return false;
    await query("update users set password_hash = $2 where id = $1", [userId, passwordHash]);
    await query("update sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [userId]);
    await query(
      "update password_reset_tokens set used_at = now() where user_id = $1 and used_at is null",
      [userId],
    );
    return true;
  });
}

// Precomputed scrypt hash used only to keep failed lookups from returning too quickly.
const DUMMY_HASH =
  "scrypt$16384$8$1$WzND36t0vp9E+7g2cGR5xw==$Nlb1IZejvF15MQ45j35FYXQox8nGMoEJZqzcQtw4of3P21msa7mML/5ZmLcsUqceEZaToFZekd9CGao91YgfdQ==";
