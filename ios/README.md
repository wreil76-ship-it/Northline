# Giv’er for iPhone

An early SwiftUI client for iOS 17+. It uses the existing Giv’er HTTPS service and accounts. It is not a web wrapper. No changes to the deployed website, server schema, or production settings are required for this shell.

## Run in Xcode

On a Mac with Xcode and XcodeGen installed, from the repository root:

```sh
swift test --package-path ios
xcodegen generate --spec ios/project.yml --project ios
open ios/Giver.xcodeproj
```

Choose an iPhone Simulator and run the Giver scheme. To sign a device build, confirm a bundle ID owned by the publisher and select the publisher’s team in Signing & Capabilities. The proposed identifier is `ca.joingiver.app`; confirm it is registered to the publisher before signing. CI uses Xcode 26 and performs simulator and unsigned device archive checks. It does not sign or upload anything to Apple.

## This build

- Existing account sign in and sign out, plus native account deletion with typed confirmation.
- Chronological Latest and Following feeds, profile summaries with privacy-aware follow counts, and text posting with server privacy warnings.
- Report posts or accounts for doxxing, harassment, threats, impersonation, or spam; follow outcomes in Safety Center.
- Block an account from its feed menu. Blocks and reports use the same server rules as the web app.

The client does not store passwords or credentials in source, print credentials, cache private API responses, or follow redirects on API calls. Server cookies and CSRF checks stay in place. The app currently points at production: do not post, block, or file sample reports from a real account. Use a dedicated test deployment/account to verify writes.

## First internal TestFlight build

1. The account holder signs in to [App Store Connect](https://appstoreconnect.apple.com/) and confirms the membership and agreements are active.
2. Register an explicit App ID for `ca.joingiver.app`, then create an iOS App Store Connect app record for **Giv’er** with that App ID, English (Canada) if available, and SKU `giver-ios`. An app record does not publish the app.
3. In Xcode 26 or later, select the Apple Developer team in Signing & Capabilities. Archive for a generic iOS device, then choose the **TestFlight Internal Only** distribution option in Organizer for the first build. This requires a signed archive; the CI preflight archive is not installable.
4. After Apple finishes processing the upload, use an internal TestFlight group for the account holder first. Do not submit for public release or invite external testers as part of this step.

## Before external TestFlight or App Store submission

- Test signed in on an iPhone: normal sessions, expired sessions, posting, privacy warnings, reporting, status changes, and blocking.
- Add tappable follow lists, GIFs/media, reactions, onboarding/recovery, and managing blocks in the app. Confirm the app’s core flows work without relying on Safari.
- Confirm the app icon, add public support and privacy URLs, privacy disclosures and age rating. Confirm how objections are filtered, how reports get a timely human response, and how users can contact the moderation team. Make sure abuse reporting and blocking pass review.
- Verify app name and bundle ID in the publisher’s account. Sign and upload a build to App Store Connect, then start TestFlight. Keep signing credentials out of GitHub and chat.

[Apple’s App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) · [Apple Developer Program](https://developer.apple.com/programs/whats-included)

## Cloud upload without a Mac at home

The separate cloud upload workflow is triggered only by an explicit `giver-internal-v*` tag. Keep the `giver-testflight` GitHub environment limited to the corresponding release tag, with a required reviewer where available. Install only a dedicated Apple key, authorized for this run, as the encrypted environment secret `GIVER_TESTFLIGHT_AUTH`. Its JSON includes `team_id`, `key_id`, `issuer_id`, `private_key` (the App Manager upload key), `certificate_p12` (base64), `certificate_password`, `profile` (base64), and `profile_uuid`. The certificate and App Store provisioning profile are explicitly matched to the Giv’er bundle, so export uses local manual signing rather than requesting Apple cloud-distribution permission. Never put it in files in this repository, chat messages, logs, or workflow artifacts. Once the upload is confirmed in App Store Connect, remove the secret and revoke the dedicated API key. Normal branch and pull request builds remain unsigned and cannot run this upload workflow.

## Native GIF beta
Create distinct iOS API keys in the GIPHY developer dashboard for the composer and feed. Configure `GIPHY_IOS_PICKER_KEY` and `GIPHY_IOS_FEED_KEY` on the Giv’er service, not in Swift source or a signed CI log. The authenticated `/api/giphy/config?platform=ios` sends only those client keys to the app; the Web key is unchanged and never used by iOS. GIPHY API and media requests are direct, PG-13 or lower, with no response/media cache (in-flight feed ID batching only). Intentional GIF searches go to GIPHY, without Giv’er member identifiers. Beta keys are rate limited; verify the native integration and applicable GIPHY terms before public rollout. All picker, selected preview and feed media display returned GIPHY user and/or source attribution where available alongside the official mark. Existing posts are stored as GIPHY IDs, not copied media.

### Welcome, recovery, and feedback
The welcome page is dismissible on the first visit and new signup; it can open the Canadian Campfire or Anywhere, using only the feed’s existing shared-location and unseen-post filters. The welcome page does not gather location or automatically follow anyone. The device remembers a local welcome flag, not an account identifier. The sign-in Forgot password screen requests a link via the website’s generic email recovery flow and preserves saved recovery-code reset as a separate option. The email token is used only on the official website. Feedback opens an editable Mail draft addressed to the established support address; the user sends it manually, and only typed details plus an optional app version are included. If Mail is unavailable, the user can copy the draft. No diagnostics, screenshot, account identity, or private content is collected automatically. Unsigned DEBUG previews support --giver-preview-welcome, --giver-preview-recovery and --giver-preview-feedback alongside --giver-preview using the synthetic transport.

## Native push notifications

Turn on the App ID Push Notifications capability for `ca.joingiver.app` and regenerate profiles. The Debug entitlement is `development` (sandbox APNs), Release is `production` (TestFlight/App Store); no background-mode entitlement is needed for visible alerts. The server must be explicitly enabled and have the matching environment-specific APNs key. No Apple private key belongs in the client or the signing workflow. In Privacy & Security, open Notification preferences, independently toggle categories, and save to trigger the permission request. The app uses session-bound registration and requests a refreshed device token on foreground for opted-in sessions only. Notification taps open Messages, Alerts, or your profile; no payload contains content or member IDs. A physical device with the appropriate signed profile is required for end-to-end APNs verification.


### Staged inline YouTube playback (disabled without verified provider status)

Native PostTile recognizes one canonical HTTPS YouTube watch/Shorts/youtu.be video ID in a visible post or visible, explicitly non-hidden quote. Replies use the same tile. Other URLs remain ordinary clickable links. The app checks its own authenticated `GET /api/youtube/config` for `{"enabled":true}`, defaulting to **off** on missing configuration, failures or malformed response. No third-party requests occur on scroll. After the viewer's explicit tap, the app requests only the video ID from `GET /api/youtube/eligibility?id=...`. Expected response: `{"id":"11-char-video-ID","permitted":true,"madeForKids":false,"embeddable":true,"ageRestricted":false}`. All positive fields are required; missing/unknown status, restricted/child-directed content, a mismatched ID and any failure stay link-only. This endpoint must use a server-held, scoped YouTube Data API key, fixed official videos.list endpoint, per-ID checks of status.madeForKids and status.embeddable plus contentDetails contentRating for age restriction; never fetch arbitrary posted URLs or send member identifiers/contents/credentials to YouTube. Do not enable configuration until this verification and the provider/privacy review are implemented and tested.

YouTube's [Developer Policies](https://developers.google.com/youtube/terms/developer-policies/) III.E.4.j require checking each embedded video's Made-for-Kids status ([official lookup guide](https://developers.google.com/youtube/data/guides/made_for_kids_status)); the privacy-enhanced player does not waive the lookup. [Required Minimum Functionality](https://developers.google.com/youtube/terms/required-minimum-functionality) specifies an HTTPS Referer with the registered app ID (`https://ca.joingiver.app`) for direct native WKWebView embeds. The player uses `www.youtube-nocookie.com/embed/<validated-id>` with autoplay 0, playsinline 1 and normal controls ([official player parameters](https://developers.google.com/youtube/player_parameters), [privacy-enhanced mode](https://support.google.com/youtube/answer/171780)). It retains YouTube attribution, advertising, captions and standard controls. A separate nonpersistent OS web view receives no Giv'er cookies or account identifiers, and preserves provider-required transient playback cookies. Main-frame navigation stays on the exact canonical embed document; user-clicked HTTPS links open externally through iOS, not as an arbitrary in-app browser. The provider controls its own subresources and child frames, so the app does not claim no third-party requests or guaranteed tracking-free playback. Scrolling away, switching players, logout, and app-background/inactive transitions close the media document.

Before enablement, update Giv'er's Charter and App Store privacy disclosures for YouTube connections (IP address, app identifier, video/request/playback activity and provider processing/advertising), confirm the partner's tracking/ad behavior and whether ATT or further consent is needed. Google Privacy Policy is linked on the tap-to-load card. Do not imply YouTube endorsements, bypass age/region/embedding restrictions, remove ads, download video, or offer background playback. Younger-member protected feed must not show external embeds.

Unsigned DEBUG fixture `--giver-preview --giver-preview-youtube` uses the synthetic app transport to render the pre-consent card and denies eligibility rather than ever contacting YouTube. Mock contract tests cover host, path, ID, main document, consent request identity and fail-closed status. Real YouTube playback on a physical iPhone is a separate authorized QA after provider status setup; no real credentials are needed for this unsigned test candidate.

### Staged age eligibility (disabled by server default)
The native app checks eligibility configuration before signup, sends a neutral date only for a gated signup or existing-account declaration, and never stores the raw birth date. A teen's server response routes to a protected, read-only reviewed Campfire with report and hide actions plus account recovery and deletion. Do not display normal feed content, general discovery, messaging, profile navigation, uploads, or broadcasting in this mode. The server rejects direct attempts from old clients. An existing member's eligibility is rechecked on foreground, invalidating pending private loads when access changes. The server can be enabled only after owner-approved staged rollout and device QA. This is self-declaration, not verified age assurance. Apple Declared Age Range requires a separate entitlement, portal capability, valid provisioning, iOS 26+ availability testing, and compliance review before claiming Apple's under-13 age-range capability in the Store questionnaire. Never enable the server or submit the app based on this draft alone.

Synthetic DEBUG-only preview flags: --giver-preview --giver-preview-youth and --giver-preview --giver-preview-age-declare. They use mock transport and never contact production. Capture both before enabling the pilot; the general adult App Store screenshots should continue to reflect the actual release features.
