import type { Metadata } from "next";
import Link from "next/link";
import { agePolicyEnabled } from "@/lib/age-policy";
import { sqlOne } from "@/lib/db";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Privacy & Safety Charter | Giv’er",
  description: "Learn how Giv’er handles privacy, direct messages, harassment reports, and account control.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/charter" },
};

export default async function CharterPage() {
  const ageSafetyApplies = agePolicyEnabled() || Boolean(await sqlOne("select 1 from adult_policy_latch"));
  return (
    <article>
      <h1>Privacy & Safety Charter</h1>
      <p>
        Giv'er is a chronological town square built in Canada. The product is
        built around privacy, safety, and a refusal to sell attention. This charter describes the commitments
        the platform makes to the people who use it.
      </p>
      {ageSafetyApplies ? <section>
        <h2>Adult eligibility</h2>
        <p>Giv’er is currently restricted to people aged 18 and older who are legally eligible to use this service in their jurisdiction. Eligibility is self-declared, not independently verified. We keep the declaration status and time, not a birth date, identity document or biometric information. Existing accounts must declare before entering social features. Accounts that have not declared or are ineligible cannot use the social features or be discovered by ordinary members. Account recovery, data export, deletion and support remain available. If enrollment pauses, restrictions remain. Contact support to correct a mistaken declaration.</p>
      </section> : null}
      <h2>Privacy by default</h2>
      <ul>
        <li>We collect account details (including your email, handle and display name), content and attachments you share, direct messages, reactions, follows, blocks, safety actions, and session records to run the service.</li>
        <li>You can export your data as JSON from the Privacy & Security Center on the website. You can optionally share a general location, such as a city or province. We do not access your GPS to personalize the feed.</li>
        <li>You can delete your account in Privacy settings on the website using your current account password and explicit confirmation. If the iPhone or Android app still asks you to type your handle, sign in on the website to delete your account securely. Deletion removes the account and its associated posts, messages, sessions and related records from the active service. Other members’ reports are separate safety records: they may contain the reported content or a selected message and can remain after account deletion to support abuse investigations, safety and legal obligations. Access to report evidence is restricted to authorized reviewers. Protected operational backups may also persist according to backup retention. Contact Giv’er Support if you have a question or request about retained information.</li>
        <li>Passwords are stored with scrypt. Sessions use HttpOnly cookies. We do not keep plaintext credentials. Session records include a client user-agent and timestamps. We use short-lived IP-based rate-limit records to protect sign-in, signup and recovery from abuse.</li>
        <li>New accounts receive one-time recovery codes for password reset. Only salted hashes of those codes are stored.</li>
        <li>You can limit account visibility, hide your Crew and Crowd lists, and opt out of search indexing.</li>
      </ul>
      <h2>Optional community usage totals</h2>
      <p>Only if you choose to allow it for your account in this browser, Giv’er counts estimated signed-in visits (a gap of 30 minutes begins a new visit), return visits from the previous UTC day, and estimated active minutes on Home, Search, Cabins, the Jukebox and News. Counts are grouped for the site owner and help improve the service. No advertising or third-party analytics service is used. We do not record specific posts, searches, cabin identities, profiles, messages, alerts, safety actions or private settings for these statistics.</p>
      <p>To avoid counting you twice, the service temporarily stores a daily pseudonymous code and the last observed minute, not your account ID or browsing history. The daily key and codes expire after the current and previous UTC day; they are removed during routine cleanup. Your own temporary records are included in your data export and removed on account deletion. Grouped totals are retained for 90 days and are not tied to your account. Declining, changing your choice in Privacy for that account on that browser, or using supported Do Not Track or Global Privacy Control signals prevents collection. This is optional and has no effect on using Giv’er.</p>
      <h2>Email password recovery</h2>
      <p>If you choose email recovery, we send your saved account email address and a one-time reset link to
        our transactional delivery provider, <a href="https://resend.com/legal/privacy-policy" rel="noreferrer">Resend</a>.
        Links expire after 30 minutes and can only be used once. We do not use recovery emails for advertising.
        A successful reset revokes old sessions and invalidates previous recovery codes. You can also use an unused
        recovery code without email delivery.</p>
      <h2>Direct messages</h2>
      <ul>
        <li>You can turn off all incoming messages or choose who can send them. Hard blocks stop new messages in both directions.</li>
        <li>Messages are not end to end encrypted. A report copies just the selected message into the moderator queue as evidence.</li>
        <li>Translation is optional and does not change the original. It runs on your device when supported, or on Giv’er’s private translation service if available. Giv’er does not save the translation.</li>
      </ul>
      <h2>Notifications</h2>
      <p>Your private Notifications tab shows recent activity on your posts and tags you can see. It respects blocks and mutes. Giv’er saves when you last marked notifications as read so your unread count stays in sync across devices.</p>
      <p>Radar is optional and private. When you place a person you follow on your radar, Giv’er saves that preference to show alerts for their new visible posts. It does not tell the person you selected them. Turning Radar off, muting, blocking or unfollowing clears that preference. You can export your own settings. Phone alerts require both Radar and optional device notification permission and may be limited during bursts of activity.</p>
      <p>Optional iPhone push notifications are off until you choose categories and permit them in iOS. To deliver an alert, Giv’er shares your device’s push token and a generic activity category with Apple’s notification service, not the person’s name, message, post, or account identifiers. You can turn each category off and sign out to unregister the device. Revoked or expired sessions no longer receive new notifications.</p>
      <h2>Advertising and third-party GIFs</h2>
      <p>
        Giv'er does not run its own advertising network or add an advertising profile to your account.
        The Latest feed is chronological. Searching for or viewing a GIPHY GIF connects your browser or
        iPhone to GIPHY. GIPHY receives your IP address, request information and any GIF search you submit;
        the web integration also uses a GIPHY-generated identifier. The native iPhone API does not send
        Giv’er account identifiers or Giv’er cookies to GIPHY. Giv’er stores the GIF reference, not a copy
        of the GIF or your GIF searches. GIPHY processes its requests under its
        <a href="https://support.giphy.com/hc/en-us/articles/360032872931-GIPHY-Privacy-Policy" rel="noreferrer"> privacy policy</a>.
      </p>
      <h2 id="community-gifs">Optional Giv’er community GIF library</h2>
      <p>When this separate feature is enabled on the website, you can upload an animated GIF from your device. Giv’er re-encodes and limits the animation on its own service, strips file metadata, and stores one processed attachment. A private draft is not listed or searchable, and is not shown to reviewers simply because you uploaded it. Attaching it to a post, including a post for approved followers, allows restricted human safety review. Ordinary member views do not display an attachment that is awaiting or has failed review.</p>
      <p>Contributing a GIF to the searchable community library is a separate, optional choice for eligible public accounts. Confirm that you created the GIF or have permission both to share it and to let Giv’er members reuse it in their Giv’er posts, replies and quotes. Do not upload another person’s private information, private images, or material you lack permission to share. Approval by a reviewer does not establish ownership or guarantee that material is lawful. A contribution is searchable only after review; you can separately choose whether to show “Uploaded by” with your existing public Giv’er handle and let members browse your other credited contributions. Giv’er does not identify you by an external social account. Authorized reviewers may know the uploading account even when public credit is off.</p>
      <p>Community searches and GIF previews use Giv’er rather than an outside GIF provider. Giv’er does not deliberately save a member-specific search history or use these searches for advertising; limited operational or security logs may be processed as described in this Charter. Giv’er uses account-based request limits and bounded storage for safety and capacity, and retains upload, review and report records needed to operate the feature. The same attachment is referenced when eligible members reuse a contributed GIF; it is not recopied for each post. If GIPHY is available, it remains a separately selected provider with its own attribution and privacy practices described above.</p>
      <p>In Privacy &amp; Security, Manage my GIF uploads lets you unlist or delete your uploads, including during a feature pause. Unlisting stops new community reuse and removes other members’ existing GIF references while retaining your own eligible posts that use it. Changing an account to approved-followers-only withdraws its community listings; returning to public does not automatically list them again. Deleting an upload removes its active attachment and references unless necessary evidence is under a lawful safety hold. Account deletion removes non-held contributions. These controls cannot recall content already delivered to another device or erase someone’s saved copy, screenshot or earlier recording. File metadata removal cannot conceal personal information visible inside an animation.</p>
      <p>For a concern about an animation itself, use “Report this GIF” where available rather than copying the material. A suspected child safety GIF referral blocks playback and ordinary review, and routes minimal restricted case metadata to the designated safeguarding owner. If a reporter deletes their account before triage while the referred asset remains, the minimal anonymous referral can be retained to allow a safety disposition; we do not retain that reporter’s identity through this exception. Only necessary selected existing evidence may be kept under a documented lawful preservation basis. No ordinary evidence preview is provided for child safety cases. A documented disposition removes the selected material rather than republishing it. Protected operational backups may persist according to backup retention. Contact <Link href="/support">Giv’er Support</Link> about privacy, safety or a rights concern.</p>
      <p>Post view totals count each signed-in account once, excluding the author. Giv’er stores the account and post identifiers to avoid counting repeat views. Other members see the total, not who viewed. Your own records are included in your data export and deleted if you delete your account.</p>
      <h2 id="podcasts">Optional hosted podcast pilot</h2>
      <p>If this separately enabled website pilot is available, approved adult public creators may upload original authorized spoken audio. The owner may approve one additional eligible existing ordinary member account for creator upload access only; the account does not gain Admin or Moderator permissions. This approval is linked to the account, not a reusable invitation or an external identity. The owner can withdraw new upload access; already committed recordings remain subject to normal independent review, listing, safety and creator deletion rules. Existing pilot capacity limits still apply. Giv’er re-encodes and limits one recording on its own service and removes file metadata. Title, description and creator’s existing public handle are listed only after independent episode review; do not share unauthorized recordings, music, private voices or personal information. Review and file metadata removal cannot guarantee ownership or conceal identifying details spoken in audio.</p>
      <p>Playback uses authenticated first-party requests, never an external podcast player or public RSS feed. Saved shows are private. Giv’er does not create per-episode play histories for advertising or record who listens to an episode; monthly aggregate byte allowances and pseudonymous member byte totals enforce hosting limits, and existing operational/security request limits apply. Capacity can pause playback. No automatic playback or advertising profiles are created.</p>
      <p>If the separate direct media delivery option is enabled, you may choose it for an independently approved recording instead of regular Play. Giv’er’s separate first-party media host delivers the audio directly and will receive your connection IP address and a temporary host-only playback cookie. The separate host does not receive your Giv’er login cookie, email, password, profile or member database. A one-use temporary permission and short-lived renewed access records let Giv’er verify the episode, current account access, moderation and byte limits during delivery. Giv’er does not use these records for advertising or listening history. Operational and provider security or network processing may apply. Direct access expires or is withdrawn when permission changes, and is not a public link. Expired access records are removed during subsequent bounded service cleanup; an idle or unavailable service may retain inaccessible expired records until cleanup resumes. The existing non-direct playback option remains available; direct delivery is never selected automatically.</p>
      <p>In Privacy &amp; Security, <a href="/podcasts/manage">Manage my podcast uploads</a> lets you unlist or remove your show and recordings, including during a feature pause. Changing your account to approved-followers-only withdraws podcast listings; returning to public requires a new explicit list action. Ordinary account deletion removes non-held contributions and the member’s byte allowance record. Use Report recording rather than copying suspected abusive material; child safety referrals immediately disable access and route privately to the designated owner. Lawful selected evidence holds, authorized disposition and protected backups operate under the existing Charter. Data already delivered cannot be recalled. Keep your own source recordings; contact Giv’er Support about retained information or export questions.</p>
      <h2>Optional YouTube playback</h2>
      <p>Ordinary video links do not load a player. If optional in-app YouTube viewing is available to
        you and you choose to load a video, Giv’er sends only its video identifier to the YouTube Data API
        to check eligibility. We do not send account identifiers, post contents or device cookies in
        this request. A shared in-memory cache expires within one minute. Restricted, child-directed,
        unavailable, or uncertain videos remain links. Loading the optional player connects your device
        to YouTube and may share your IP address, app identity and playback activity with Google under its
        <a href="https://policies.google.com/privacy" rel="noreferrer"> privacy policy</a> and
        <a href="https://www.youtube.com/t/terms" rel="noreferrer"> YouTube Terms of Service</a>.
        You can decline to load the player and open the link externally instead. Giv’er does not upload or
        modify YouTube videos or sign you into Google.</p>
      <h2>Approximate Jukebox room activity</h2>
      <p>While the Jukebox is visible, your signed-in device sends a small room-only activity signal about every
        30 seconds. Giv’er temporarily counts distinct accounts, not tabs, and shows only an approximate total
        to eligible signed-in Jukebox visitors. The count does not mean people are listening. Signals expire
        after about 75 seconds and close or background signals remove that tab when received.
        No names, handles, IP addresses, listening events, online history or persistent presence records are stored
        for this count.</p>
      <h2 id="apple-music">Optional Apple Music player in the Jukebox</h2>
      <p>Apple Music tracks can be opened in Apple’s official embedded player only when you explicitly choose
        Load Apple Music player. Giv’er sends no account credentials to Apple and does not download, store,
        synchronize or retransmit music. Loading connects your device directly to Apple, which may receive
        IP address, device or browser information, the selected track and playback activity, and use its own cookies/account under its
        <a href="https://www.apple.com/legal/privacy/en-ww/" rel="noreferrer"> privacy policy</a>.
        Apple controls the player, availability, previews, sign-in and subscription requirements.
        Close the player or open Apple Music directly at any time. No player starts with a featured turn,
        and the selected player stays pinned visibly while the Jukebox discussion scrolls. Switching browser tabs does not close
        a player you already loaded, but Apple and your browser control whether playback continues. While a player is selected,
        the Jukebox continues its usual periodic availability and session check when the browser allows it. No new music player
        starts in a hidden tab. Leaving the Jukebox in that tab, closing the player or losing access to the track ends the embedded player.</p>
      <h2 id="external-videos">Optional Facebook, Instagram and TikTok embeds</h2>
      <p>On the website and supported versions of the iPhone and Android apps, public Facebook and TikTok video
        links and Instagram post links may offer an optional player provided by the external service. Players
        are off by default. A link appearing in a Giv’er post does not by itself contact the provider. You can
        leave it unopened, choose Load for that individual player, or choose Open original to visit the external service instead.</p>
      <p>Where automatic loading is available, you can choose to load players as they scroll into view.
        Facebook and Instagram share one choice; TikTok has its own separate choice, off by default even if
        you previously allowed Facebook and Instagram. Each choice is saved locally for your Giv’er account
        on that browser or installed app, not applied to other accounts or devices. You can change your choice
        in Privacy at any time. On the website, supported Do Not Track and Global Privacy Control signals
        keep automatic external players off. On iPhone, automatic loading requires iOS 18 or later and is off
        when Reduce Motion is enabled. The manual Load option is available in supported app versions.</p>
      <p>Some copied sharing URLs can reveal the sharer’s account or contain tracking or private access details.
        Giv’er rejects known opaque social share links in new public posts, replies and contextual notes,
        hides affected legacy links from public-facing views, and locally removes recognized tracking parameters
        from direct public links while retaining content identifiers. We do not resolve opaque links for readers. When writing on the website, you can explicitly choose to convert supported Facebook or TikTok video share links. Only then does Giv’er send the shortened URL to that provider to verify the public destination. No Giv’er credentials or draft text accompany it; the raw link is not stored by the conversion service. Only a verified direct URL is returned for review. Authors of public posts with hidden links may also explicitly request verification of one stored shortened link and confirm its replacement, regardless of the normal editing deadline. Only that link is replaced; the original posting date, engagement, and authorized moderation evidence stay intact. Otherwise use a direct public video, Reel or page link. This does not remove
        the original creator or page owner’s public attribution, personal information people put in media,
        or every possible tracking or identity mechanism.</p>
      <p>Loading an official player connects your browser or app directly to Meta (Facebook and Instagram)
        or TikTok. The provider may receive your IP address, public link and browser and device information even if
        you do not start playback, as well as any viewing and playback activity. Providers may use cookies or
        similar tracking technologies, including for their own advertising or personalization purposes,
        under the <a href="https://www.facebook.com/privacy/policy/" rel="noreferrer">Meta Privacy Policy</a> or
        <a href="https://www.tiktok.com/legal/privacy-policy?lang=en" rel="noreferrer"> TikTok Privacy Policy</a>.
        Your browser may send existing provider cookies. The native apps use isolated players with limits
        on browser data storage and cookies; this does not prevent every form of provider tracking. Opening
        the original link externally may use that service’s own sign-in session.</p>
      <p>Giv’er does not send your Giv’er account details, sign-in credentials or session tokens to these
        providers through the players. We do not keep copies of linked videos, run provider scripts in
        Giv’er itself, or sign you into the provider. TikTok playback requires you to tap Play. You can close
        a player, retry a failed load or open the original link. The provider controls whether content is
        available for embedding. Declining these optional players does not limit your use of Giv’er.</p>
      <h2>Anti-doxxing and anti-harassment</h2>
      <ul>
        <li>Posting personal phone numbers, government ID-like numbers, or street addresses is against the rules.</li>
        <li>The composer warns when a post looks like it contains that information. Clear direct threats and requests for exploitative sexual material involving children are screened before publication. No automatic screen can identify every harmful post; use Report for human review.</li>
        <li>Image uploads are re-encoded on the server so EXIF and GPS metadata are stripped before storage.</li>
        <li>When prepublication media review is enabled, photos and videos selected for sharing, including profile photos and attachments on approved-follower accounts, are held from other members until an authorized reviewer approves them. Only you and authorized reviewers can inspect held material; unattached drafts are not reviewed. A rejected attachment stays private, and you can remove it.</li>
        <li>Hard block, mute, and keyword mute are available to every account.</li>
        <li>To discourage repeat signups during a suspension, Giv’er uses a random cookie on this site and links its hash to the account for 90 days. It is not used for advertising, and sharing an internet connection is not a reason to block signups.</li>
        <li>Do not post targeted threats, hate, sexually explicit content, nonconsensual intimate imagery or graphic violence. Reports cover these categories as well as doxxing, harassment, impersonation and spam.</li>
        <li>Members can edit their own post text for up to five minutes after publication. Edited posts are marked. Earlier text is private, included in your own data export, and kept for safety investigations for seven days before routine cleanup unless a report relates to the post. Authorized reviewers can view earlier versions only in the report queue.</li>
        <li>Moderators can hide or remove posts, warn or suspend accounts, or dismiss a report with a written reason.</li>
        <li>The person who filed a report can see its status and outcome in Safety Center.</li>
      </ul>
      <h2 id="child-safety">Child Safety Standards</h2>
      <p>Giv’er prohibits child sexual abuse and exploitation (CSAE), including grooming, coercion,
        sexual exploitation, trafficking, and child sexual abuse material (CSAM), whether real or generated.
        Do not request, share, distribute, or link to such material.</p>
      <p>To report suspected child safety violations, use Report on the relevant post, profile or received
        message, or Report this GIF when the community GIF library is available, and choose Child Safety / Sexual Exploitation where available, or contact <Link href="/support#child-safety">Giv’er Support</Link>.
        Include only the minimum necessary context, such as a post reference. Do not download, copy, forward,
        or attach suspected illegal material. For immediate danger, contact local emergency services.</p>
      <p>Child safety referrals are prioritized for the designated safeguarding owner. The ordinary report queue does not display the suspected content or attachments. Report the existing item rather than copying or describing its material.</p>
      <p>Authorized reviewers assess child safety reports, restrict access to prohibited content and accounts,
        and take action as appropriate, including reporting to relevant authorities and preserving information
        when required by law. We do not ask members to collect suspected illegal material.</p>
      <h2>Feedback and support</h2>
      <p>App feedback is voluntary. The iPhone app creates an editable email draft with the text you choose
        to provide and, if available, the app version. It does not attach private logs, screenshots or account
        identifiers. Nothing is sent until you send it. Contact <Link href="/support">Giv’er Support</Link> for
        help, privacy questions, or safety concerns you cannot report in the app.</p>
      <h2>What we will not do</h2>
      <p>
        We will not sell personal data, build advertising profiles, or treat harassment reports as an automated brush-off.
        Safety decisions are recorded so the outcome is visible.
      </p>
    </article>
  );
}
