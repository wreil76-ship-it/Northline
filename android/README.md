# Giv’er native Android candidate

Native Android Java UI (not a WebView wrapper), Java 17, min SDK 26, target SDK 36, AGP 8.13.2 / Gradle 8.13. Uses the existing Giv’er HTTPS API. No production server change, account creation or production test is performed by CI.

Early beta scope: existing account sign-in, password reset email, server-driven age restriction, Latest and Following, Canada only, trending, text posts, inline replies and quotes (Unicode keyboard), original post navigation, reactions, boosts, bookmarks, deletion, search, profiles and Crew/Crowd, alerts with separately verified profile and post routes, direct messages, reporting/blocking, account deletion with exact handle confirmation. Android shares existing account identities and safety rules; no GPS, contacts, advertising or analytics. Signup and additional account settings go through the existing trusted website; this avoids a new signup path that could weaken browser-based repeat-offender protection.

The app uses platform TLS with no redirect following and a private in-memory cookie jar, no durable session or private content cache. App backups are disabled. Direct messages and login have secure display flags. All writes use the server's authenticated session and CSRF headers, except the public login/reset endpoints. A private or redacted alert actor cannot be resolved using a guessed handle. Server policy remains authoritative.

Not ready for Play distribution. Next: authenticated photo and video rendering, native file picker with privacy limits, GIF provider licensing and Android configuration, optional mute/notification preferences, native account creation only if abuse protections remain equivalent, long-feed performance, Android-specific push infrastructure, media playback and consent, pagination, accessibility and keyboard audit, signed emulator/physical device closed testing. No YouTube playback is enabled by this client. Signup, privacy controls and media behavior must be verified end to end before public launch; Android must not weaken the adults-only rollout. No keys, billing settings, signed release or Play Console changes are included.

Build from `android/` with Gradle 8.13 and Android SDK platform 36:
```
gradle testDebugUnitTest lintDebug assembleDebug bundleRelease
```
Tests are synthetic transport and policy contracts and do not reach production. The debug APK is only for developer/emulator testing and the unsigned release bundle is not a Play upload. Emulator interaction, real-device login and hardware integration must be separately verified before any tester rollout.

Official Google Play new personal account requirements: one-time US$25 developer registration, Android device verification, at least 12 testers continuously opted in for 14 days before applying for production access. No enrollment or charge authorized by this commit.

Radar: supports private new-post alerts in the in-app Notifications tab and per-follow profile opt-in once the server supports it. Device push is not implemented and is a separate beta milestone.
