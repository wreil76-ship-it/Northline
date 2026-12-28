# Approved ordinary podcast creator: development-only enrollment

This narrow stage is stacked on the tested private and direct media development drafts. It does not start or pay for a server, activate hosting, invite/contact a person, create an account, approve an actual member, alter a role or deploy anything.

## Owner action

After an eligible creator independently creates their normal Giv'er account, the configured site owner can open Admin → Podcast hosting readiness → Approved podcast creator, enter the exact existing handle and explicitly confirm upload-only approval. The handle is resolved to the immutable account ID under the canonical safety/ownership lock; no new account or reusable invitation token is created. Only one extra ordinary creator slot is available. No account email, password, IP, private profile or member list is returned by this panel; the current handle and approval eligibility are shown only to the authorized configured owner.

The account must already be an unsuspended adult with public account visibility and ordinary member role. No moderation, admin, platform permissions, hosting flag or capacity setting changes. The existing configured-owner uploader allowlist remains explicit and unchanged. The two-show global ceiling, one show per creator, 12 global episodes and all per-show, queue, duration, size, storage, rate, direct and proxy bandwidth limits remain unchanged. If existing shows already fill capacity, approval alone does not create additional space.

## Creator experience

Use the existing Giv'er account, go to Podcast Hub → My podcast studio. The approved member can create their show, prepare one entitled original spoken recording, attest to rights and upload through the same authenticated canonical API and private media worker. No unauthorized clips/music/private voices. The upload is queued, processed, authenticated immutable receipt verified and committed before independent moderation. A distinct eligible moderator or configured owner reviews each recording; an uploader never approves their own content. No public unreviewed audio. Ordinary independently approved/listed remote episodes may offer the already-tested optional direct first-party player; owner preview, pending review, reports and held evidence retain existing rules.

## Revocation and lifecycle

The configured owner may revoke the exact currently approved immutable account ID, with separate explicit confirmation. New show/episode preparation, uploads and relisting that require creator authorization stop at the server immediately. Unattached remote reservations/receiving/queued/processing/ready jobs are retired and authorized exact deletion outbox receipts remain pending until verified; no new commitment from a revoked or older enrollment generation. Already committed approved or pending episodes are **not** silently unlisted, deleted or republished by revocation. Existing independent review, listing, privacy, adult eligibility, suspension, block/mute, safety reports and held evidence rules continue applying. The creator may unlist and remove existing material through Studio, subject to lawful hold constraints; relisting/new upload requires current eligibility and approval. A retained show still consumes the existing global show ceiling.

The approved account reference cascades on account deletion. The normal password-gated account deletion and remote object receipt/hold handling remain intact. Withdrawal does not erase evidence selected under lawful preservation, release cases, change authorization for moderators or affect other members.

## Activation and smoke tests

Do not enable production podcast flags, grant real creator access or increase hosting limits merely because this draft exists. The separate Toronto server trial, encrypted scratch/swap, sustained CPU/memory/resource benchmark, TLS identity, backup/restore, provider cost/abuse controls, actual connectivity and owner-approved activation remain separate steps.

Use only disposable synthetic member accounts, keys and silent audio in the enrollment, mobile owner approval, ordinary creator Studio, independent moderation and direct/proxy delivery tests. Verify exact handle rejection/slot cap, non-owner/CSRF refusal, no admin routes for approved ordinary creator, rights and review boundaries, revoke and reapprove race behavior, account removal, remote purge receipts and child safety hold regressions. The existing proxy/direct baseline drafts must remain green.

For a future, separately reviewed Go Live feature, the canonical server-only `isApprovedPodcastCreator(q,user)` and `approvedPodcastCreatorGeneration(q,user)` helpers read the same current ordinary eligible account slot. The generation allows a later server-owned authorization to bind to one enrollment lifetime and fail after revoke/reapprove. Neither helper creates or changes an approval, exposes the generation to a browser, bypasses owner checks or enables a feature flag. Callers must provide a fresh canonical user row under their own authorization gate. No live streaming route, state, permission or operation is implemented in this stage.
