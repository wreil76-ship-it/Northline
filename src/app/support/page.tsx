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
      <h2 id="install">Installing Giv’er on iPhone or iPad</h2>
      <p>The website app shortcut is different from the native iPhone beta in Apple's TestFlight app.
        You do not need TestFlight to use the website app.</p>
      <h3>Website app on your Home Screen</h3>
      <ol>
        <li>Open <a href="https://joingiver.ca/">joingiver.ca</a> directly in Safari or Chrome.</li>
        <li>In Chrome, tap Share beside the address bar, then Add to Home Screen. This requires iOS or iPadOS 16.4 or later and a current version of Chrome.</li>
        <li>In Safari, tap Share, then Add to Home Screen. If you see Open as Web App, turn it on and tap Add.</li>
        <li>Tap the new Giv’er icon on your Home Screen. Sign in with your existing Giv’er account.</li>
      </ol>
      <p>If Chrome does not offer Add to Home Screen, update Chrome and iPadOS or iOS, or use Safari.
        If you opened a link in an app’s built-in browser, open the website directly in your usual browser instead.
        See the <a href="https://support.google.com/chrome/answer/15085120?co=GENIE.Platform%3DiOS" rel="noreferrer">Chrome instructions</a> and
        <a href="https://support.apple.com/en-ca/guide/ipad/ipad8f1f7a29/ipados" rel="noreferrer"> Apple iPad instructions</a>.</p>
      <h3>Native iPhone beta in TestFlight</h3>
      <ol>
        <li>Install <a href="https://apps.apple.com/app/testflight/id899247664" rel="noreferrer">Apple TestFlight</a> from the App Store.</li>
        <li>Open the Giv’er TestFlight invitation link you received on that device. On Apple’s invitation page, tap View in TestFlight and allow Open if prompted.</li>
        <li>In TestFlight, tap Accept and then Install, if a compatible build is offered.</li>
      </ol>
      <p>If Chrome opens the invitation page but does not launch TestFlight, tap the invitation from Mail or Messages,
        or copy the invitation link into Safari and follow Apple’s prompts. The operating system and Apple’s
        TestFlight service control this handoff. Giv’er cannot force it from the website.</p>
      <p>The current beta targets iPhone on iOS 17 or later; it is not a dedicated iPad-native build.
        TestFlight determines whether a compatible build is available for your iPad and iPadOS version.
        A missing Install button may mean the device, OS or invitation is not eligible. You can still use the
        Giv’er website on iPad. See <a href="https://testflight.apple.com/" rel="noreferrer">Apple's TestFlight installation instructions</a>.</p>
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
        choose Child Safety / Sexual Exploitation in the Report menu where available, or email <a href="mailto:wreil76@gmail.com?subject=Giv%27er%20child%20safety%20concern">Giv’er Support</a>.
        Share only the minimum necessary context; do not download, save, forward or attach suspected illegal material.
        If a child is in immediate danger, contact local emergency services.</p>
      <h2>Apple Music in the Jukebox</h2>
      <p>The approximate active-in-Jukebox count is visible-room activity only, not the number listening. No member names or listening history are shown.</p>
      <p>Choose Load Apple Music player on a supported track to listen individually inside the website.
        Signed-out listeners may get a 30-second preview. Full tracks require eligible Apple Music access
        and the player may ask you to open Apple Music to sign in. Use Listen on Apple Music if playback
        is unavailable here. Nothing plays automatically or in sync with the featured queue. While listening, the player stays pinned and you can post replies in Discuss this song below it. Close the player or leave the Jukebox to stop.
        Read the <Link href="/charter#apple-music">privacy details</Link> and
        <a href="https://artists.apple.com/support/1117-apple-music-marketing-tools" rel="noreferrer"> Apple’s player information</a>.</p>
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
      <h2>Podcast hosting pilot</h2>
      <p>When the optional hosted podcast pilot is enabled, approved creators can create a show and upload original authorized spoken recordings in <Link href="/podcasts/manage">My podcast studio</Link>. Episodes require independent review before listing; the player loads only after a listener chooses Play episode. Current length, file-size and hosting limits appear in the studio and can stop an upload or playback. No external podcast distribution is provided. To unlist or remove an upload, including during a pause, use My podcast studio or Privacy settings. For retained information, export or rights concerns contact Giv’er Support; never email passwords or suspected abusive recordings.</p>
      <h2>Privacy and account deletion</h2>
      <p>Read the <Link href="/charter">Privacy &amp; Safety Charter</Link>. To permanently delete your account,
        sign in and open <Link href="/settings">Privacy settings</Link>, then enter your current account password and confirm permanent deletion. If an older app shows a handle field, use the website instead.
        This removes your account across the website and native apps. Other members’ safety reports may contain limited evidence that remains after deletion, and protected backups may persist as described in the Charter.</p>
      <p>If you cannot sign in, including if your account is suspended, you can still <a href="mailto:wreil76@gmail.com?subject=Giv%27er%20account%20deletion%20request">request account deletion through Giv’er Support</a>. Include your @handle and, if available, contact us from the email registered with that account. We may need to verify ownership securely before carrying out the request. Do not send passwords, recovery codes, reset links or private messages. We will explain the next steps and confirm when the request is completed.</p>
    </article>
  );
}
