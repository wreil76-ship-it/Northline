export function mailConfigured(): boolean {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = (process.env.EMAIL_FROM ?? process.env.RESEND_FROM ?? "").trim();
  return apiKey !== "" && from !== "";
}

export function mailFromAddress(): string {
  return (process.env.EMAIL_FROM ?? process.env.RESEND_FROM ?? "").trim();
}

// Email reset links can call this later. Recovery codes remain the default path.
export async function sendPasswordResetEmail(_to: string, _resetUrl: string): Promise<boolean> {
  if (!mailConfigured()) return false;
  return false;
}
