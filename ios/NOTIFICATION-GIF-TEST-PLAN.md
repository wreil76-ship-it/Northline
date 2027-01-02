# Native notification and ordinary GIF acceptance gates (draft only)

Base: exact owner candidate f35e3a88417c9f60d05f074aad4fb9866f097e7e,
tree 3570f3d13ebf25c1dee27688cf9f412579d7c38c. This patch has not been
compiled or run on a simulator/device; do not sign, upload, publish, or
replace the existing owner build based solely on this document.

## Native debug fixtures and actual UI tests

Use the existing isolated debug preview URLProtocol; never contact production.
On an authorized iOS test machine, generate the existing project and
run the new Foundation-only NotificationGIFContractTests with all existing
Swift package contracts, then NotificationReceiptUITests and
NativeOriginalGIFUITests on phone and iPad. The separate focused workflow
overlay (branch dot/giver-ios-notification-gif-candidate) includes the two
new UI classes plus all six prior required community/reply/privacy methods;
then run the complete existing suite, including CommunityAssetUITests,
the compact composer/hit targets, inline reply normal send and failed retry,
Home scroll preservation, account eligibility, privacy, and video tests.
Use the protected project's existing simulator workflow; no paid runner or
signing change is implied.

- Alerts: open inbox and refresh/scroll without a read request; explicitly
  tap one post/profile and verify exactly one receipt, correct destination,
  remaining unread count, and no second receipt on revisit. Debug fixture
  asserts 4 -> 3 -> 2 -> 1, then 0 on explicit Mark all.
- Approval/reviewer notifications: open exact allowlisted owner status and
  moderation queue routes. Debug fixture displays the intended path without
  opening Safari or contacting Giv'er. Confirm first-party real browser
  handoff separately: no session credentials in URLs, browser sign-in if
  necessary, revoked memberships or mod roles rejected by website. No
  automatic preview, no moderator identity/private content exposed.
- Normal GIF draft: use synthetic debug selection for deterministic UI and
  wire checks. Rights is initially off; Full Send unavailable. Enable
  rights then send; debug server requires original GIF bytes unchanged in
  multipart, CSRF, kind=gif, rights=true, contribute=false, credit=false,
  and exactly one authorized communityGifId in the post/reply. Reject
  duplicate uploads or ordinary photo/external GIF fields. Confirm both
  Home new post and inline reply. Remove/cancel draft, failed upload and
  failed post/PII retry should preserve text appropriately, and reuse an
  already uploaded draft ID only for the same active account.
- GIF rendering: preserve existing red/blue animation and green meme
  CommunityAssetUITests (Home, thread, reduced motion, visibility/consent).
  The new debug GIF tests verify bytes-and-rights flow, not animation pixels.

## Separate real OS Photos picker test (not yet executed)

1. Boot clean iPhone and iPad simulators with Photos access in a synthetic
   debug build and seed the original two-frame GIF file from the unchanged
   fixture base64 below using the simulator's add-media command. Do not
   import the member's private device photos or sign into a real account.
2. Open Giv'er Home -> New post -> Add photo/video -> Photos and select the
   seeded GIF through the actual system Photos picker, not the debug
   "Use synthetic original GIF" button. Check original GIF rights control,
   no photo rasterization, no media selection mixing, and Full Send disabled
   until explicit agreement. Use the same isolated preview protocol to
   verify the multipart original bytes and private flags, then post and
   replay after independent review via a synthetic server fixture.
3. Repeat from an inline reply. Reopen draft, cancel/remove attachment,
   retry after a failed send without duplicating upload, sign out in flight,
   and test an ordinary photo plus the unchanged video path. Test GIF + photo
   or GIF + video refusal, invalid/truncated/static GIF and a >4 MiB GIF;
   server remains authoritative for dimensions, frames, time, processed size,
   global count and total storage. Neither native nor web bypasses review or
   public-listing consent. System Photos permission denial or a provider that
   cannot supply a declared GIF's original file must fail visibly without
   uploading a static surrogate.
4. Use real VoiceOver/keyboard activation (opening a row only), app
   background/foreground, two simultaneous badge refreshes, account switch,
   return from browser, and old-server response without readToken. Confirm
   reads are never triggered by GET, scroll, push receipt, follow, or preview.
5. Only after all actual checks pass, generate independent exact build
   evidence and ask before signing or issuing any replacement build.

Synthetic GIF bytes (original two-frame 1x1, 100 ms frames; no private data):
```
R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAALAAAAAABAAEAAAICRAEAIfkEAAoAAAAsAAAAAAEAAQAAAgJMAQA7
```
