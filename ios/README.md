# Giv’er for iPhone

An early SwiftUI client for iOS 17+. It uses the existing Giv’er HTTPS service and accounts. It is not a web wrapper. No changes to the deployed website, server schema, or production settings are required for this shell.

## Run in Xcode

On a Mac with Xcode and XcodeGen installed, from the repository root:

```sh
swift test --package-path ios
xcodegen generate --spec ios/project.yml --project ios
open ios/Giver.xcodeproj
```

Choose an iPhone Simulator and run the Giver scheme. To sign a device build, confirm a bundle ID owned by the publisher and select the publisher’s team in Signing & Capabilities. The current identifier is a development placeholder. The CI build is unsigned and does not upload anything to Apple.

## This build

- Existing account sign in and sign out, plus native account deletion with typed confirmation.
- Chronological Latest and Following feeds, profile summaries with privacy-aware follow counts, and text posting with server privacy warnings.
- Report posts or accounts for doxxing, harassment, threats, impersonation, or spam; follow outcomes in Safety Center.
- Block an account from its feed menu. Blocks and reports use the same server rules as the web app.

The client does not store passwords or credentials in source, print credentials, cache private API responses, or follow redirects on API calls. Server cookies and CSRF checks stay in place. The app currently points at production: do not post, block, or file sample reports from a real account. Use a dedicated test deployment/account to verify writes.

## Before external TestFlight or App Store submission

- Test signed in on an iPhone: normal sessions, expired sessions, posting, privacy warnings, reporting, status changes, and blocking.
- Add tappable follow lists, GIFs/media, reactions, onboarding/recovery, and managing blocks in the app. Confirm the app’s core flows work without relying on Safari.
- Confirm the app icon, add public support and privacy URLs, privacy disclosures and age rating. Confirm how objections are filtered, how reports get a timely human response, and how users can contact the moderation team. Make sure abuse reporting and blocking pass review.
- Verify app name and bundle ID in the publisher’s account. Sign and upload a build to App Store Connect, then start TestFlight. Keep signing credentials out of GitHub and chat.

[Apple’s App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) · [Apple Developer Program](https://developer.apple.com/programs/whats-included)
