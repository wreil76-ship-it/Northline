const RESEND_API = "https://api.resend.com/emails";

export function mailConfigured(): boolean {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = mailFromAddress();
  return process.env.PASSWORD_EMAIL_RECOVERY_ENABLED === "1" &&
    apiKey !== "" && from !== "" && !/[\r\n]/.test(from);
}

export function mailFromAddress(): string {
  return (process.env.EMAIL_FROM ?? process.env.RESEND_FROM ?? "").trim();
}

// Server-only transactional delivery. No tracking, attachments, accounts,
// password material, or response details are intentionally logged by Giv'er.
export async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<boolean> {
  if (!mailConfigured()) return false;
  try {
    const response = await fetch(RESEND_API, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: mailFromAddress(),
        to: [to],
        subject: "Reset your Giv’er password",
        text: `Someone requested a password reset for a Giv’er account using this email address. If that was you, open the link below to choose a new password. It works once and expires in 30 minutes.\n\n${resetUrl}\n\nIf you didn't request this, ignore this email. Your password will remain unchanged. Never forward this link or share it with anyone.`,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
