# Angry and Skull reactions

The web reaction picker adds Angry (😡) and Skull (💀) after the original six. These are ordinary reactions, not flags, reports, moderation decisions, or new ranking signals. Existing visibility controls, limits, one reaction per member/post, and explicit removal remain unchanged. The API accepts the two new string values and returns their counts under the existing response fields.

## Release and rollback

Migration 113 replaces the original six-value CHECK with an eight-value CHECK in one transaction. It does not rewrite any reaction, timestamp, unique key, or count. The migration runs on startup for the persistent PGlite data volume and through the existing PostgreSQL migration runner where applicable. Take and verify a backup before deployment and verify upgrade, health, and existing reaction counts before enabling use. Unknown strings still fail validation.

For application rollback, keep the widened database constraint; reverting it while new values exist would reject legitimate data. Older web clients may display an unfamiliar own reaction as an unselected Like until refreshed. A strict database downgrade is safe only after verifying there are no new-value rows (or after an explicitly approved, lossless archival/migration plan). Never silently delete or rewrite reactions.

## Existing native clients

The iOS release-candidate source decodes reaction values as optional strings and shows the server's aggregate likeCount. It does not crash on a new value, but the six-choice menu uses a 👍 visual fallback and a generic notification caption. Its explicit Remove reaction action still works. Add both options to the next private iOS release.

Android 0.12.0's JSON model accepts additional keys. Its fixed six-value picker and explicit six-count sum cannot display the new choices or their correct aggregate, and an unfamiliar user's reaction is displayed as unselected. The next Android build must extend all three option arrays, derive option-list length dynamically, use the server's total, and preserve removal and scroll. Do not broadly activate new web reactions before the native limitations are resolved or explicitly accepted. Native source is not modified by this change.

The existing validation and data format for the original six reactions and legacy action=like toggles are unchanged. All tests use isolated synthetic users.
