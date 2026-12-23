# Giv’er Live — local no-spend rehearsal

**This is not livestreaming in production.** It is a control-plane rehearsal: no video provider, account, billing, camera, microphone, stream keys, playback URL, or media upload. It cannot be turned on on the current Fly app. The feature is off unless `GIVER_LIVE_MODE=simulation` is explicitly set on a loopback-only, isolated server; set `ADMIN_HANDLES` for the synthetic owner before starting. Bind the Next server to loopback explicitly (e.g. `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3124`), sign in locally, open `/live`, approve an active public-profile broadcaster and try starting, joining, reporting and stopping a simulated broadcast. No component needs to be added to production navigation yet.

## Guardrails exercised

* Only the owner can grant or revoke broadcasting privileges; private, suspended and missing accounts cannot broadcast. Revocation ends an active rehearsal.
* One broadcast at a time, at most 10 default minutes; default five simultaneous viewer seats. Each seat is session-bound for 30 seconds and must be explicitly renewed. The broadcaster does not consume a seat.
* Authentication, CSRF, block, mute, suspension and visibility checks are enforced on the server, including after a change. Rate limits apply to regular actions.
* Atomic single database gate protects allocation. Entire duration × viewer capacity is reserved before startup; all minutes remain reserved after an early stop or account deletion. Limits default to 100 daily / 1,000 monthly delivered minutes and 200 monthly recording minutes, in UTC. Starts that would cross midnight UTC are refused. Explicit configuration may lower or raise limits only within a constrained rehearsal maximum. If configuration or database admission fails, no access is given.
* Members report using a category, one report per broadcast, no names shown to other members or in the moderator queue. Moderators can stop any currently active rehearsal; the broadcaster can stop their own. There is no chat, no public recording and no tracking of viewing history. Reports and ended rehearsal metadata are purged on subsequent successful operations after 30 days; anonymous reservation accounting persists 90 days.
* These are **simulated** seats and budgets, not provider-confirmed or invoice guarantees. Expiry is enforced during state reads/mutations; there is no live media to stop if all clients leave.

## Before connecting a paid provider

Official Cloudflare docs:
- https://developers.cloudflare.com/stream/pricing/ — current pricing is US$1 per 1,000 minutes delivered and US$5 per 1,000 minutes of stored video, prepaid in storage increments. Delivered playback is rounded to segment durations; buffering/prefetch, replays and embedded/direct clients can consume delivery.
- https://developers.cloudflare.com/stream/stream-live/ and https://developers.cloudflare.com/stream/stream-live/start-stream-live/ — RTMP/SRT live recordings are automatic (WebRTC currently cannot be recorded); configure signed playback and deletion after an approved retention period.
- https://developers.cloudflare.com/stream/viewing-videos/securing-your-stream/ — signed URLs restrict access, with expiry and optional restrictions, but are not single-use, account-bound concurrent seats. Exposed signed URLs may be reused until expiration.
- https://developers.cloudflare.com/api/stream/live-inputs/methods/delete/ — disabling/deleting live input is not evidence every recording or every previously issued playback URL has become inaccessible.

Do not connect an actual provider based on this prototype alone. Even with conservative reservation estimates, direct provider playback would be vulnerable to token sharing and concurrent sessions, reporting latency, rounding/prefetch and recording/ingest after a stop failure. The provider's actual invoice can exceed an application-side estimate. There is no affirmative evidence of a hard Cloudflare spend cap suitable for this deployment.

Before enabling:
1. Wayne approves exact monthly budget, pilot viewers and storage/currency assumptions, then separately authorizes the merchant and any charges. No paid account or keys should be created merely to test the prototype.
2. Choose an actual media delivery path with enforceable provider-side hard cap or an independently metered authenticated gateway limiting every segment/request and concurrent session without revealing provider media URLs, and validate that provider charges match the admitted segments, accounting for retransmission, rounding, prefetch and buffering. Ingest needs provider-enforced expiration or an independently reliable watchdog that can stop publishing. Verify real stop, expiry, restart/crash recovery, playback and recording deletion. Consider a provider sandbox that cannot charge.
3. Use least-privilege scoped credentials, no real tokens in logs, API responses or repository; signed playback, short expiry, no anonymous/public access, private default recordings, explicit retention and deletion. Operator alerts and reconciliation against provider usage must fail closed (including unknown/late usage or provider failure); reserve contingency separately and disable broadcasting when exhausted.
4. Validate regular member and staff controls for reporting/blocking, moderation staffing, appeal workflow, trust/privacy language, streaming copyright and account terms. Ensure real approval/revoke/stop and suspensions disconnect publishing **and** viewing immediately. Staff emergency stop does not refund budget.
5. Verify end-to-end on real browser and iPhone using consenting synthetic or beta accounts before launch. This rehearsal does not claim the native camera, playback, provider or actual invoices have been tested.
