// Exactly 32 bytes from the server's cryptographic token generator, encoded
// as unpadded base64url. Never accept a member handle / ID or a URL as a code.
export function inviteCode(value: unknown): string | null {
  return typeof value === "string" && value.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
