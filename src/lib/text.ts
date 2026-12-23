const HANDLE_RE = /^[a-z0-9._]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
}

export function normalizeHandle(value: unknown): string {
  return cleanText(value, 20).toLowerCase();
}

// Login accepts the form users see beside their profile name. Strip only a
// single leading @ from a syntactically valid handle; keep existing email
// normalization and reject malformed identifiers via the normal lookup.
export function normalizeLogin(value: unknown): string {
  const login = cleanText(value, 120).toLowerCase();
  return login.startsWith("@") && isValidHandle(login.slice(1)) ? login.slice(1) : login;
}

export function isValidHandle(handle: string): boolean {
  return HANDLE_RE.test(handle);
}

export function isValidEmail(email: string): boolean {
  return email.length <= 120 && EMAIL_RE.test(email);
}

export function extractHashtags(body: string): string[] {
  const found = body.match(/#[\p{L}\p{N}_]{1,40}/gu) ?? [];
  return [...new Set(found.map((tag) => tag.slice(1).toLowerCase()))];
}

export function extractMentions(body: string): string[] {
  const found = body.match(/@[a-zA-Z0-9._]{3,20}/g) ?? [];
  return [...new Set(found.map((m) => m.slice(1).toLowerCase()))];
}

export function passwordProblem(password: string): string | null {
  if (password.length < 10) return "Use at least 10 characters.";
  if (password.length > 128) return "Password is too long.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Include at least one letter and one number.";
  }
  return null;
}
