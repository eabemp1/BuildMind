# Work Missions: deterministic foundation (test-only draft)

This is the first narrow backend step toward BuildMind Work acting on a founder's
goal while they are elsewhere. It does not create an always-on AI agent, contact
anyone, publish content, use an LLM, start a scheduler, add hosting, or prove a
new customer. No live/staging migration is applied by this PR.

## First mission

"Find my first customers" means **prepare a review packet**, not guarantee users.
An explicitly allowlisted synthetic founder selects their own project, one
channel, optional audience, agrees to test-only preparation and sets spending to
zero. The backend persists one open mission per owner across projects. One
explicit test worker tick builds a draft from up to 50 existing exact-project
tracker candidates and 50 saved leads (at most 5 proposed candidates). Only
tracker contacts with a saved HTTPS link and previously saved direct/ready
page/map leads with matching source URL and evidence qualify. No live web fetch,
invented prospect, auto-contact, or conversion claim. A bounded list is marked
as such; unavailable reads fail closed and are not mistaken for an empty list.
Missing context or suitable sources produces a clear request for input. Drafts
and interview questions are in the mission packet only. The founder reviews
the evidence, appropriate channel, and draft, then uses the existing tracker
and evidence workflows themselves. Acknowledging a packet does not mark an
outreach action, customer conversation, paid signup, or milestone completed.

The mission remains reviewable after refresh, browser exit or worker interruption.
State: queued → running → ready_for_review or needs_input; an explicit owner
operation cancels or acknowledges ready review. Cancellation and review release
the open-owner slot. A 24-hour expiry prevents indefinite queued work; an
expired lease is reclaimed at most three times. An owner can start again after
cancel/review/expiry. No auto-generated Work library entries: a single atomic
mission packet avoids duplicate public library items and preserves existing
document limits and edits. Library linking is a separate scope, requiring
transactional item identity, owner/project revalidation, user approval and
preservation of prior library edits/deletions.

## API and controls

- `GET /api/work/missions?projectId=…[&missionId=…]` is private read-only.
- `POST /api/work/missions`: start with operation UUID and strict request,
  cancel/review with mission UUID, current revision and operation UUID. Explicit
  HTTPS public origin only, no forwarded-header trust, exact current owner and
  selected project, bounded request JSON; no caller-provided owner, role or lease.
- `POST /api/cron/work-missions`: test-only manual tick with strong existing
  cron secret and separate worker flag. It accepts no user-controlled scope.
  No GET mutation, not referenced by any cron manifest or deployment.
- Default off: both `WORK_MISSIONS_TEST_ONLY=1` and an explicit UUID allowlist
  `WORK_MISSIONS_TEST_USERS` (1–10 unique IDs) are required; worker also requires
  `WORK_MISSIONS_WORKER_TEST_ONLY=1`. SQL independently checks exact project
  owner, project snapshot, and explicitly enabled synthetic test mode at start,
  claim and finish. Do not enable these flags on production.
- DB migration has one owner/project scoped table, RLS owner read and restricted
  column privileges (no lease token or project snapshot exposure), service-only
  mutation/RPC. Partial unique open-owner index, indexed due queue, one active
  global lease, SKIP LOCKED, revision/token CAS and atomic single-row packet.
  If a worker dies, its fence expires; cancellation or scope change stops a
  stale completion. Exact operation replay is safe; conflicting input is refused.
- No automatic alerting. Future recurring work requires explicit consent and
  known local timezone/quiet-day policy; do not reuse tolerant quiet-day read
  fallbacks. A failed/missing preference, timezone or quiet-day record suppresses
  automatic work. Existing portable scheduler accepts fixed minute/hour slots;
  a recurring tick needs separate qualification/authorization and one scheduler
  only. The durable DB due queue survives downtime instead of depending on a
  browser timer or Next `after()`.

## Full Work roadmap, not 35 agents

The existing `lib/work/registry.ts` remains unchanged (35 catalogue entries,
five groups). `lib/work/missions/contract.ts` defines typed capability metadata:
prerequisite, permitted preparation action, artifact, evidence requirement,
cost class, approval class and existing tool IDs. Only first_customers can
start. All other capabilities are explicitly not implemented; unsupported
goals, tools, budgets or dispatch commands fail closed.

| Group | Future goal | Reuse examples | Outcome boundary |
|---|---|---|---|
| Reach people | first customers | prospects, outreach, interview kit | actual founder-recorded replies, not drafts |
| Check it's wanted | validate problem | survey, interview/pricing test | observed responses/corrected experiment receipts |
| Publish and sell | prepare launch | one pager, announcement, launch plan | private draft, never automatic publication |
| Pitch and apply | prepare raise | pitch outline, intro, application | verified eligibility and evidence; no automatic submissions |
| Plan and build | plan build | PRD, build plan, action plan | founder-approved requirements and measured completion |

Paid research and model steps are not in this pilot. Existing `generateWork`
can retry multiple model/provider chains; paid feature counters may fail open.
Current `canUsePaidOpenAI()` checks a verified interactive request and cannot
authorize a cron job by forging or storing a founder bearer. A future optional
one-call worker capability must derive the owner from a current fenced lease,
recheck `hasCurrentPaidPeriod` (no trials, grace, metadata/legacy-only access),
reserve a strict durable per-step allowance and the existing monthly OpenAI
budget **before** invoking a bounded priced provider, and never retry an
ambiguous charged attempt automatically. Research budgets must cover shared
provider usage, not just Discovery's local cap. External sends, publishing,
paid actions and notifications remain outside this contract.

## Scope audit (separate follow-up)

On base `9b37384df7f01f009da2fecc22ee7a5f8703cc45`, `/api/agents/run`
queries explicit projectId by owner but if it returns no project it proceeds
with account-level founder_context/idea and retains that projectId for the
agent_runs insert. Foreign/missing/unavailable explicit project scope appears
able to fall through (runtime impact depends on deployed constraints; not
tested on production). Before reusing this route for autonomous work, separately
fix and test 404/503 before quota/reservation/provider/run insert, keeping
explicit no-project idea mode separate. No changes to that route here.
Existing Work context includes legacy unassigned reflections and account-wide
inferred facts; this pilot deliberately does not reuse that scope for a project
mission. The existing Work/item routes, #266 login/tour, #267 Founder Mirror,
public /try and interactive Work UI remain unchanged.

## Qualification

Pure planner/contract and route-entry tests plus isolated PostgreSQL workflow
cover owner/project isolation, ACL, budget/test-mode fail-closed, concurrent
start/replay/conflict, one lease, stale worker/cancel/expiry fencing, scope
change, bounded retry, review and no duplicate packet. Standard full CI and
portable build are also required. This is a source-only candidate, not an
authorization to install schema, enable the worker or deploy.


## Reconciliation and staged integration boundary (2027-01-01)

Canonical `c1b5a1938b1654a30bcd98e470d24d8e93d07ccd` includes the separate
agent-run project ownership fix (#274 in #288); the old explicit foreign/missing
project fallback audit above is historical. This still does NOT authorize
agent/model reuse, library linking or runtime activation. Mission source paths
are disjoint from the recent production release and UI-only #272. The migration's
timestamp is after main's latest migration. No remote schema inspection or write
was required for the reconciliation.

#272's independently qualified synthetic Work experience matches the pinned
contract (56 example MissionViews, 48 allowed action vectors, unsupported
commands rejected). It has no runtime transport. Keep it a separate draft.
For a future signed UI, only the current start/cancel/review actions are real;
GET list returns the latest at most ten exact-project missions, not complete
history. Read failed, stale or malformed results as unavailable; discard any
response from a previous account/project/request generation. Use one operation
UUID for the identical immutable intent on an ambiguous response and reconcile
409 by fresh read before a new explicit choice. Only an authoritative success
returns the new mission/revision; copying, review, mock progress or local clock
cannot prove execution or customer outcomes.

Pause/resume, persisted edits, per-deliverable approval, observations, activity,
receipts, notifications and paid research remain unimplemented. A future
pause would atomically fence/revoke a current lease and prevent claims until an
explicit new revision-guarded resume, not simply stop polling. Provenance for
future immutable mission-scoped events/receipts must distinguish generated
preparation, founder-reported unverified observations, and independently
verified external evidence from a separately authorized source. No event or
approval schema is added here. See coordination on #269 issue comment
8292443897.

## Explicit gates before any shared environment or release

1. Owner approves **staging-only schema application**: named isolated nonproduction
   Supabase project, exact migration checksum and dependency/catalog preflight,
   backup/restore plan and two explicitly synthetic test owners/project fixtures.
   A separate current check must establish that the staging database is not a
   shared active payment/other agent test dependency. No production data or
   credentials, no destructive schema changes or unapproved price/identity settings.
2. Only after that explicit staging schema approval and verified migration, owner
   separately approves the **staging-only test flag and allowlist** and one
   bounded manual worker qualification. Keep production flags off. Verify
   scope, idempotency, lease loss/recovery, cancellation, retry, real owned evidence
   or clear needs-input, zero budget, and no external transport. Test cleanup
   leaves no pilot activation or recurring trigger.
3. Agree exact UI transport contract and qualification plan before wiring #272.
   Demonstrate a founder actually obtains and reviews a useful, editable draft
   from their own real project context; distinguish test preparation from a
   customer win. Adoption requires consent and observed founder use.
4. Automatic recurring scheduling, real-owner widening, paid model/search,
   durable events and receipt/approval upgrades, notifications, production
   migration, runtime flag activation and deployment are **separate approvals**,
   not implied by this source or staging readiness. No recurring work or
   provider expenditure before its own budget, approval and safety design.
