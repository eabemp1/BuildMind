# Held test-only Work mission UI integration

Stacked on reconciled dark #269 at 0afe566. Existing #293/#291 fictional
preview remains exactly independent and untouched in behavior: if
WORK_MISSION_UI_PREVIEW=1 the example screen wins and performs no mission
transport. The durable pilot requires WORK_MISSIONS_UI_TEST_ONLY=1,
existing WORK_MISSIONS_TEST_ONLY=1 and exact server-authenticated existing
UUID allowlist. All remain default off. This is a disposable fixture proof,
not a real founder release, schema rollout, scheduler or spending approval.

The Work shell retains its 35-tool discovery and manual handoff. The new
pilot component reads the selected project's latest ten server views and
only accepts the exact validated contract. Failed or malformed/foreign
read is unavailable, never empty; stale account/project/version results
discarded. Start requires explicit audience, chosen channel, exact project,
consent and fixed test-only zero budget. User-initiated POST only; a
bounded uncertain request retains its immutable operation UUID in memory,
refreshes server state before a same-intent retry, or user elects to use
current status. 409 requires a fresh read and new explicit choice, no
automatic retry or stale revision. On re-entry, server state is canonical;
no persistent local packet/evidence or raw audience storage.

Queued/running status is observed from server only; no client worker
trigger, progress fabrication or pause/resume actions. Separate privileged
fixture worker runs explicitly in test only. Real persisted review packets
contain owned saved-source drafts and questions, never verified contacts,
outcome or revenue. Copy is manual. Review acknowledges packet only, never
edits/sends/publishes or saves it in Work Library. Cancel sends exact server
revision. Acknowledged status and actual latest history survive reload.
No independent receipt, activity log, schedule, notification, user outcome,
model/search, paid quotas or external dispatch is implemented here.

Browser qualification uses two synthetic Auth owners and exact disposable
PostgreSQL migration through strict local adapter, and mocks only unrelated
Work shell reads. The actual Work page and actual mission routes operate
against native mission state; no real user data or provider. Includes
ambiguous response replay, manual worker, review/cancel, reload, no foreign
packet or fake outcome. This branch must NOT merge or deploy without
separately approved staging schema/API/UI/flag gates.
