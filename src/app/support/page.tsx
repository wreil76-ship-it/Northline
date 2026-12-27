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
      <p>Need help with Giv’er on the web, iPhone or Android? We’re here to help.</p>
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
        You can block an abusive account, including in the iPhone and Android apps. Our moderators review reports.</p>
      <p>For a credible immediate threat to personal safety, contact emergency services; a Giv’er report is not an emergency service.</p>
      <h2 id="child-safety">Child safety</h2>
      <p>Read our <Link href="/charter#child-safety">Child Safety Standards</Link>. To report a child safety concern,
        use the in-app reporting controls or email <a href="mailto:wreil76@gmail.com?subject=Giv%27er%20child%20safety%20concern">Giv’er Support</a>.
        Share only the minimum necessary context; do not download, save, forward or attach suspected illegal material.
        If a child is in immediate danger, contact local emergency services.</p>
      <h2>External videos</h2>
      <p>On supported versions of Giv’er, Facebook, Instagram and TikTok links can offer optional official players.
        To watch one, choose Load. To automatically load players in view where supported, open Privacy
        (Privacy &amp; Security on iPhone) and choose whether to allow Facebook and Instagram or TikTok separately.
        Both choices are off by default. TikTok stays off when only Facebook and Instagram are enabled.
        You can change the choices on each account and device at any time.</p>
      <p>Copied social sharing links may reveal the sharer’s account. Giv’er blocks known opaque sharing links
        from public posts and hides affected older links. On the website, use Convert Facebook link privately or Convert TikTok link privately in the composer to explicitly authorize verification with the provider. Review the verified direct URL before posting. If your own older public post has a hidden link, choose Repair hidden link privately, review the verified public address and then confirm. Your existing post and engagement are preserved. If verification fails or the link is unsupported, use the direct public video, Reel or page address instead. Known tracking parameters are removed locally, but creator names and personal information
        inside the original media cannot be hidden by Giv’er.</p>
      <p>If a player is blank or unavailable, use Retry player where offered, close it, or choose Open original
        to visit the provider. Some videos are private or restricted and cannot play inside Giv’er.
        Read about what external players may share with the provider in our <Link href="/charter#external-videos">Privacy &amp; Safety Charter</Link>.</p>
      <h2>Privacy and account deletion</h2>
      <p>Read the <Link href="/charter">Privacy &amp; Safety Charter</Link>. To permanently delete your account,
        sign in and open Privacy, then choose Delete account and confirm your handle.
        This removes your account across the website and native apps. Other members’ safety reports may contain limited evidence that remains after deletion, and protected backups may persist as described in the Charter.</p>
      <p>If you cannot sign in, including if your account is suspended, you can still <a href="mailto:wreil76@gmail.com?subject=Giv%27er%20account%20deletion%20request">request account deletion through Giv’er Support</a>. Include your @handle and, if available, contact us from the email registered with that account. We may need to verify ownership securely before carrying out the request. Do not send passwords, recovery codes, reset links or private messages. We will explain the next steps and confirm when the request is completed.</p>
    </article>
  );
}
