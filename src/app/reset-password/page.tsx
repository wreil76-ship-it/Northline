import type { Metadata } from "next";
import { EmailRecovery } from "@/components/EmailRecovery";

export const metadata: Metadata = {
  title: "Reset your Giv’er password",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function PasswordResetPage() {
  return <EmailRecovery />;
}
