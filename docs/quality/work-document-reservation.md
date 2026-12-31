# Private shared Work document reservation candidate

Existing allowance: exactly two saved section-kind Work documents per UTC
month for effective Free; effective Builder (including trial) has no document
cap. Short variant messages, existing-row regeneration, prepared_work and
evidence_test are not counted. The service obtains plan from existing canonical
trial/subscription resolver; client cannot supply a plan or limit.

The two counted application creation paths (Work generation and deterministic
interview guide save) now share a transaction-level owner advisory lock.
Reserve before AI usage or generation, count saved rows plus active receipts,
and expire reservations after five minutes. Finalization inserts and marks
receipt saved atomically (or returns an exact saved replay); release cannot
undo a saved row. A receipt cannot finalize after expiry or UTC month rollover.
An unknown finalization response prompts a library check rather than reporting
an unconfirmed unsaved artifact. No raw interview answers enter any new API
or receipt. Same normalized guide ID gets a busy response during an outstanding
save; exact replay after commit works even at cap. Separate generation HTTP
requests still use separate server-issued attempt IDs (existing behavior);
this does not claim cross-request generation idempotency.

**Release hold:** this is an additive migration and private candidate, no hosted
migration. Apply reviewed schema before app deployment; missing RPC fails
closed instead of using an unqualified legacy count. Keep interview Save flag
off until hosted qualification. The invariant is for the two migrated app
writers, not arbitrary SQL or direct authenticated PostgREST writes (existing
work_items policy/grants require hosted inspection before claiming a global
invariant). Verify no other writer or grant can bypass it, schema/RLS, account
plan transitions, rollback/recovery and exact authenticated hosted journey.
A short-term reservation captures server-authorized plan at admission; it is
not a long-lived grant; no billing policy change. A plan may change during
the max five-minute reservation; existing admitted work is allowed to finish
within the same UTC month, thereafter a new admission is required. Receipt
metadata contains no inputs/payload and can be reviewed for retention
separately. No new cron, provider, external service or charge.
