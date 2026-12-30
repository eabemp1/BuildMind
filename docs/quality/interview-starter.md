# Private interview starter (local qualification candidate)

This is a deliberately small Sites-inspired vertical slice: founder intent → immediate
usable guided conversation → optional saved Work artifact → separately consented
evidence. No generic website builder, generated executable code, automatic outreach,
new AI calls, external provider, hosting, payment, or production schema change.

- Entry: existing Work catalog and the selected project's Today interview action.
  Keep the existing prepared-work and exact Today receipt routes unchanged.
- Use the same selected project and verified owner scope; two editable fields
  (audience/learning goal) use only the selected project's known context.
  Deterministic questions about past behavior and session-only raw answers
  reuse SurveyWorkspace. No preview writes or task completion.
- Explicit **Save guide (not answers)** only, using the existing work_items schema.
  Save is default-off both in UI and server route; test-only flag
  WORK_INTERVIEW_STARTER_SAVE=1 must not be enabled publicly before shared
  cap and hosted qualification. Preview remains usable while save is off.
  Server derives a UUIDv8 from owner/project/normalized brief/template version.
  The existing primary key arbitrates simultaneous exact-intent creation; a
  duplicate is read back only with exact owner/project/kind/inputs/payload.
  A changed artifact returns conflict, never overwrites. Raw answers never
  belong to the API contract or persisted artifact. If policy permits, only
  the already-scoped and consented anonymous survey observation path may later
  record separately confirmed experiment evidence.
- The preview/run is free and no AI usage is reserved. A fresh saved document
  observes the existing Work monthly document allowance; exact replay stays
  available at cap, without another row. **The existing count-then-insert
  allowance is not globally atomic across concurrent *different* guide inputs
  or ordinary generated documents.** Do not claim a hard transactional cap.
  A shared database reservation/serialization contract across all document
  authors is a separate review before enforcing that stronger guarantee;
  this increment neither changes price nor invokes payment.

## Qualification/release checklist
- Actual Work/Today route: same-project prefills, no silent project switch,
  first question visible on explicit start, no automatic provider call.
- Keyboard and mobile 320/390/1440, light/dark, no overflow; real Next browser
  run required (rendered component tests alone do not establish visual proof).
- Confirm native existing work_items PK race from independently connected
  sessions; the test-only fixture uses the same migration, no new schema.
- Exact duplicate idempotency, foreign project, malformed/oversized payload,
  changed draft, read failure and allowance edge tested via isolated real API.
- Compare preview/save requests; no raw answers, no external send,
  no interview/signup/payment/Today completion created.
- Reconcile exact serving hotfix and hosted auth/schema gates before any release.

## Separate shared document reservation release gate

A narrow service-only database RPC and receipt state should be common to every
new Work document author, not just the deterministic interview starter:

1. Under a transaction-level advisory lock on owner + UTC calendar month,
   verify owner/project/kind and the server-authoritative plan; exact operation
   replay returns its prior receipt. Count existing saved document IDs plus
   unexpired outstanding reservations (excluding finalized receipts).
2. Atomically reserve one free slot before any existing AI generation starts.
   A zero-model starter can reserve and save in the same transaction. Existing
   exact-row regeneration is not a new document. No phantom Work rows or
   synthetic activity, no new provider calls.
3. Finalize once by inserting the intended Work row and completing its
   reservation in one transaction; release a failed reservation or expire it
   after a bounded TTL. Expired requests must not subsequently insert without
   a fresh reservation. Validate project/kind/revision and scope on every
   transition. Do not trust a client-provided limit or plan.
4. Native proof must exercise independently connected requests for different
   guide/document types competing for the very last slot, duplicate retry,
   failed/expired reservation, recovery, rollback, owner isolation, and no
   double counting. Review actual hosted table grants/direct PostgREST
   writes and migration/rollback before enabling either save route.

This is a proposed pre-release design, not an implemented or deployed schema.
