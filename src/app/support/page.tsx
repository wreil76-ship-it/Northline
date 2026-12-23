import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Giv’er Support",
  description: "Contact Giv’er for account help, safety questions and app feedback.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/support" },
};

export default function SupportPage() {
  return (
    <article>
      <h1>Giv’er Support</h1>
      <p>Need help with Giv’er on the web or on iPhone? We’re here to help.</p>
      <h2>Contact us</h2>
      <p>Email <a href="mailto:wreil76@gmail.com">wreil76@gmail.com</a> for account help, app bugs,
        feature requests, privacy questions or safety issues you cannot report in the app.</p>
      <p>Please never send a password, recovery code, reset link, private messages or another person’s private information.</p>
      <h2>Account access</h2>
      <p><Link href="/reset-password">Request a password reset link</Link> using the email you registered with.
        If that does not work, use a saved recovery code. If you can sign in, account controls are in Privacy.</p>
      <h2>Reporting and blocking</h2>
      <p>Use the Report control on an offending post, account or received message. Choose the reason
        and add only the necessary context. You can check the report outcome in Safety Center.
        You can block an abusive account, including in the iPhone app. Our moderators review reports.</p>
      <p>For a credible immediate threat to personal safety, contact emergency services; a Giv’er report is not an emergency service.</p>
      <h2>Privacy and account deletion</h2>
      <p>Read the <Link href="/charter">Privacy &amp; Safety Charter</Link>. To permanently delete your account,
        sign in and open Privacy, then choose Delete account and confirm your handle.
        This removes your account on both the website and iPhone app. If you cannot get into your account,
        contact support for help regaining access.</p>
    </article>
  );
}
