# Proposed moderation evidence retention (NOT active policy)

The release36 audit used real local API and mobile browser with synthetic media/messages and confirmed user records, own posts, both directions of messages, sessions and media are removed. Reports created by other users can retain copied message evidence after the message and target user references are nulled. A deleted parent post currently cascades to descendant replies even if authored by another person; quotes by another author retain their own text while the source reference becomes null. Preserve the current behavior until Wayne decides whether to preserve replies with a deleted-parent placeholder. No data is removed or policy activated by this draft.

## Options for decision after Canadian and relevant worldwide legal review

- **30 days after a human closes a case:** minimizes privacy exposure, may limit repeat-harassment or appeal investigation.
- **90 days after closure (recommended for discussion):** balances appeals and coordinated abuse investigation against data minimization. This is a proposed interval, not a current promise.
- **180 days after closure:** more time to investigate repeat abuse, but more sensitive content held. Only if documented operational/legal need justifies it.

Open cases need active periodic review; no open case should be left indefinitely just to retain evidence. Preserve evidence longer only for a documented valid legal/safeguarding hold with restricted authority and scheduled review; remove held material when the hold ends under the approved policy. Never republish, email or download abuse evidence except under an authorized safeguarding/legal process. Data in operational backups is a distinct retention policy and must be verified separately, not inferred from code.

## Enforcement proposal (not implemented)

1. Confirm legal basis, reasonable response times, appeal process and user-facing notices with qualified counsel; decide closed-case interval, handling of ongoing abuse, legal holds and actual backup rotation.
2. Add explicit case closure timestamp/retention due date (existing resolved_at for closed cases), authorized hold metadata with reason, auditable role separation and hold review date. Minimize sensitive notes and record only necessary case evidence.
3. Dry-run a retention job on a disposable copy and report counts only; test open/reviewing exclusion, closed-case expiration, legal hold, concurrent decisions and reruns. Never delete an active investigation or member content merely because the report was closed.
4. After separate owner approval and fresh backup, implement least-privilege scheduled purge of expired case evidence/PII (or entire case where no longer needed), minimal nonidentifying operational aggregates only, restricted audit trail. Verify restored backups do not silently reintroduce expired records.
5. Establish a manual request workflow for suspended/locked-out members with secure ownership verification, authorized execution, completion confirmation, no secrets by email, and a record of legal exceptions. Add measured response goals only when actual staffing can meet them.
6. Publish accurate retention and deletion information once decided and implemented. The Charter draft only clarifies current possible retention; it intentionally does not claim a finite or indefinite schedule.
