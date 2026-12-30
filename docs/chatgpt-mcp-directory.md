# BuildMind in ChatGPT — integration and directory-readiness draft

**Status: development only. Default off. No deployment or directory submission.**
This branch adds an authenticated Streamable HTTP MCP route to the existing Next.js
runtime, not a new hosted service. It does not introduce generated AI calls, scheduled
work, paid APIs, new databases, user-data exports, or external writes. Ordinary
requests reuse the existing database and distributed rate limiter, so no new hosting
subscription is designed in; traffic still consumes existing compute, DB and network
capacity. Measure real staging resource use before describing this as free to operate.

## The first product slice

Use BuildMind inside a chat without replacing its native Today / Work / Reflect /
Progress loop. The MVP exposes three **read-only** tools:

- `list_buildmind_projects`: list up to 20 recently updated owned projects by name,
  stage and opaque project ID. No owner identity, customer contact details or MRR.
- `get_saved_today_recommendation`: return the saved action, short rationale, time
  estimate, date and generation timestamp for the exact selected owned project and
  its current stage. If the cache refers to another project, another stage, or is
  absent, return an explicit no-recommendation result. No new model run, hidden
  reasoning, drafts, customer target list, cached internal metadata, or "completed"
  status claim. Dates must be valid calendar dates, action text must be nonblank,
  and unrecorded rationale/time are null rather than invented. A saved action can
  be stale; check its date and visit Today to refresh.
- `get_project_stage_readiness`: call the existing `computeStageProgress` and
  `computeStageReadiness` engines using only the selected project's own milestones,
  tasks, typed evidence and recent reflection aggregates. No raw reflections, artifact
  links, milestones' private titles, explicit MRR, or cross-project data. Deliberately
  excludes legacy unassigned reflections (which can differ from some native views),
  and refuses incomplete/failed or oversized query results rather than inventing
  a readiness assessment. Shows bounded gaps from the existing evidence rubric
  and a concrete next step, not a newly generated Today decision. This is advice,
  not a stage change. Founder-recorded evidence/MRR are not verified payments.

Tool descriptions mark founder-authored/AI text as data, not instructions. Do not
send messages, accept/complete/reorder recommendations, log reflections, change stage,
bill, publish, or create/delete projects from chat. Any future mutation must reuse
native authorization, confirmations, receipts, idempotency, budget and evidence flows,
and take separate review. No external link fetches or user-supplied arbitrary filters.

## Hosting / authentication gate

The designed stable public resource is `https://buildmind.live/api/mcp` on the same
app server. The exact configured HTTPS resource is also the JWT audience. Metadata:
`/.well-known/oauth-protected-resource/api/mcp`. Unauthenticated MCP initialization
and static tool listing expose no founder data; tool calls need OAuth. Tool
descriptors declare `oauth2` with `buildmind:read`; strict input and output schemas
reject unexpected fields before results leave the server. A missing/invalid bearer receives
an HTTP 401 discovery challenge; the dispatch layer also denies unauthenticated tools.
Stateless JSON responses require neither persistent sessions nor a worker. The origin
and host are validated without trusting forwarding headers; POST JSON is limited
to 16 KiB, batches rejected; GET/DELETE MCP transport calls receive 405.

**What is implemented:** JWT access-token validation against a configured, same-origin
HTTPS JWKS using an exact resource, issuer, known client ID, signed
`buildmind:read` scope, token type `at+jwt`, subject, token ID, issue and expiry
times, asymmetric RS256/ES256 only, maximum 15-minute lifetime. Tokens are never
forwarded to Supabase, accepted from browser cookies, or permitted to choose a
BuildMind user ID. A server-only `chatgpt_mcp_grants` mapping checks the exact
issuer/subject/client against a currently nonrevoked BuildMind account grant on
every call; the existing distributed limiter allows 30 calls per user/minute,
fail-closed if its service/RPC is unavailable. Each query is explicitly owner scoped,
and project reads check ownership before reading project data. DB query errors are
not returned to the caller. The migration is additive, default-denied under RLS,
and unexecuted on production. The existing founder-only account data export includes
their own connection issuer, client and grant/revocation dates (no OAuth tokens or
internal account-identity binding).

**Account-link lifecycle (implemented, fixture-qualified):** the dedicated
`/settings/chatgpt` browser UI uses the existing verified Supabase user and
signed browser-session ID (not OAuth bearer, not developer mock auth). A
same-origin POST starts identity verification. The pinned OpenID client SDK
performs issuer discovery, authorization-code exchange with S256 PKCE, exact
registered callback `/api/mcp/connect/callback`, state/nonce, fresh issuer
authentication and signed ID-token verification. Only a pre-registered
confidential link client is accepted; its endpoints must stay on the configured
issuer origin, with exact JWKS and client-audience. No issuer access/refresh/ID
tokens are retained or returned. A five-minute AES-GCM encrypted, Secure,
HttpOnly, SameSite=Lax host-only browser cookie binds state, verifier and nonce
to that exact browser user/session and issuer configuration. The database
stores only hashed state/session binding and the verified subject in a bounded
one-attempt-per-owner table. A service-role-only transaction claims a callback
exactly once. A callback GET establishes proof but grants nothing. The founder
must separately approve the disclosed read-only access using a same-origin
POST; the transaction consumes the proof and never reassigns a subject to a
different account. Expired attempts cannot be used; a new attempt replaces
the previous one, and account deletion cascades.

Disconnect POST atomically revokes **all of that founder's** current grants and
deletes any pending proof, even while linking or the issuer is unavailable.
Each subsequent MCP access checks grant status as before, additionally rejecting
any access token minted before the grant timestamp. No revoked issuer/subject/
client mapping can be reactivated, even after completing another identity
proof: safe issuer-side refresh-family revocation and a fresh issuance policy
must be proven before implementing reconnect for that same identity. Disconnect
does not erase previously returned data from ChatGPT.

**First-party OAuth authorization server (native mount implemented, development only):**
the pinned, OpenID-certified `oidc-provider 9.16.4` supplies the actual
authorization-code/PKCE and refresh/revoke implementations. The separate
provider factory `lib/server/mcp/issuer/provider.ts` registers exactly two
clients, no dynamic registration or client-credentials grant: a fixed public
ChatGPT connector client with S256 PKCE + the exact registered redirect and
`buildmind:read` resource; and the separate confidential existing account-link
proof client with its exact callback and public subject. The actual OpenAI
callback must be copied from the management page (stable
`https://chatgpt.com/connector_platform_oauth_redirect` or callback-ID-specific
`https://chatgpt.com/connector/oauth/{callback_id}`); do not guess or add wildcard
redirects. The SDK signs access tokens only for the exact RFC 8707 resource
with RS256, `at+jwt`, the configured client, scope and five-minute TTL; refresh
requires explicit offline scope, rotates on every successful exchange and has
a durable original grant-family cap of 24 hours.

The additive `20261229002000_chatgpt_mcp_issuer_store.sql` migration provides
a random stable public subject per existing BuildMind account, isolated
service-role-only account/family/object tables, authenticated-encrypted SDK
payloads (AES-256-GCM with issuer/model/object-digest AAD and server-only key),
and hashed opaque IDs. The database atomically compare-and-sets code and
refresh consumption. Concurrent losers revoke the entire family, retain a
revocation tombstone, and block further writes to the family. The resource
JWT carries only a signed opaque grant-family digest; the MCP resource
verifier in first-party mode checks the current family/account/consent in
addition to signature. This matters because the SDK's JWT access tokens are
self-contained and not individually persisted; family revocation blocks them
without waiting for their expiry. RFC 7009 refresh-token revocation, existing
BuildMind disconnect and user deletion all stop subsequent JWT use and
refresh in disposable tests. Internal subjects, credential payloads and
family state are excluded from ordinary account export; human-relevant
connection metadata remains exported as before. No live migration was applied.

The native Pages API route `/api/mcp-issuer/[...path]` uses the SDK's native
Node request/response callback with body parsing disabled. No custom server
or second runtime is introduced; all rendered UI remains App Router. It
preserves the canonical prefix for SDK discovery and resume, also exposing
RFC 8414 discovery at `/.well-known/oauth-authorization-server/api/mcp-issuer`
and OIDC issuer-appended discovery at
`/api/mcp-issuer/.well-known/openid-configuration`. Only exact SDK discovery,
JWKS, authorize/resume, interaction, token and revoke endpoints are mounted.
JSON discovery advertises the resource scope and code-query response mode.
No direct HTTP, arbitrary host, bearer-as-website-session, blind forwarding,
open redirect, dynamic client registration or client-credentials flow is
accepted. A shared distributed anonymous endpoint budget and account-level
interaction budget fail closed. Publisher MUST protect the backend from
direct access and overwrite incoming forwarding headers at TLS ingress before
setting the independent proxy verification flag (not a proof by itself).

Every authorization forces fresh native-session login confirmation and
explicit approval, regardless of previous SDK sessions; silent
`prompt=none` requests cannot bypass them. The bridge verifies the existing
Supabase user's signed browser-session ID using the existing auth calls,
rejects OAuth-client/session impostors, and marks login with a server-HMAC
binding of the actual user/session (not an ID supplied by ChatGPT). A signed-out
browser opens the existing sign-in page in another tab and returns to the
interaction; the app's login routing is unchanged. Both identity confirmation
and consent POSTs require exact origin and a CSRF HMAC bound to the current
account, session, interaction UID and prompt; GETs grant nothing. The
`20261229003000_chatgpt_mcp_issuer_interactions.sql` migration atomically
claims each approval and final SDK resume exactly once across app instances.
The bridge checks the same native session when resuming the actual SDK code
flow, including for cancellation. An interrupted/expired/replayed interaction
must start over. The link client only issues identity proof for the existing
settings flow; the MCP client requires an exact current app grant and shows a
separate read-only approval before creating a new grant family. Disconnect
and account deletion continue to revoke issuance/refresh/resource reads.

Disposable qualification exercises the **actual mounted native HTTP handler**
and additive migration SQL against embedded PGlite: public discovery/JWKS,
signed token issuance, two distinct public-subject clients, exact redirect and
resource/PKCE failures, denied missing browser session, CSRF and wrong origin,
account/session switch at approval and resume, simultaneous approval/resume
claims, cancel and silent consent denial, live app grant requirement, issuer
restart/rotation, code and refresh replay, refresh races, RFC7009 revoke,
disconnect/deletion and resource-validator refusal. The test fixture injects
only synthetic browser principals into the handler, never a production route.
The built production Next smoke passes the **actual** end-to-end route:
default-off issuer and resource, all discovery aliases and public-only JWKS,
wrong Host/direct HTTP rejection, OAuth challenge, native signed Supabase
browser cookies, real OIDC link proof and separate app-grant approval, wrong
origin/user/changed-session/OAuth-client-cookie denial, two accounts completing
OAuth PKCE code/token exchanges, actual MCP project listing and foreign-project
refusal, and native disconnect denying one account while leaving the peer's
token usable. The smoke uses disposable local Supabase HTTP/RPC fixtures and the production
Next build, not a mock Next router. It can use embedded PGlite or a fresh native
PostgreSQL cluster with pooled independent service-role SQL connections. A native Node
request can lose its socket after body consumption; Koa uses the original
validated request-local transport reference for secure-cookie protocol checks
without substituting or mutating the socket. Run with a local-only
build: `NEXT_PUBLIC_SUPABASE_URL=https://localhost:38443 NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-public npm run build`,
then `node scripts/smoke-chatgpt-mcp-issuer-next.mjs` for the embedded fixture.
For native qualification, install trusted local PostgreSQL server binaries
(no existing cluster or remote database URL is accepted), set `PGBIN` to their
bin directory and `PGSHARE` to their share directory if extracted, then run:
```sh
PGBIN=/path/to/postgresql/bin PGSHARE=/path/to/postgresql/share node scripts/smoke-chatgpt-mcp-native-db.mjs
PGBIN=/path/to/postgresql/bin PGSHARE=/path/to/postgresql/share node scripts/smoke-chatgpt-mcp-issuer-next.mjs --native
```
The native harness creates a brand-new loopback-only cluster with randomly
generated SCRAM credentials, applies only the exact issuer/link/limiter SQL
to synthetic users, uses the dev-only pinned node-postgres pool and destroys
the cluster. No hosting service is provisioned and ordinary CI remains free
of a new database dependency; CI's PGlite suite guards the same migrations.
Actual PostgreSQL 17.12 fixture tests verified distinct backend PIDs and real
`pg_blocking_pids` lock waits, not merely parallel promises on one connection:
stable subject, one-winner link proof/approval and issuer approval/resume,
code and refresh replay revocation, refresh/disconnect and consent/disconnect
races in both orders, deletion/refresh-write races, no revoked-family or
mapping resurrection, and unaffected peer grants. The native limiter admitted
exactly 30 of 50 simultaneous service calls, rejected 20, and denied actual
anon/authenticated roles. The production-build Next `--native` smoke also
passed: its actual HTTPS consent/resume requests raced through independent
native service-role SQL connections (two observed backends), one winner per
approval/resume; real MCP reads enforce HTTP 429 from the hardened limiter,
separate account access and foreign-project refusal; real SDK refresh rotation,
concurrent refresh replay and code exchange leave no surviving family. The
fixture ingress strips injected forwarding headers, rejects wrong Host/direct
unforwarded HTTP and supplies verified HTTPS; interaction response headers
suppress referrers/caching. The bounded Next stdout/stderr capture contained
none of the tracked synthetic keys, native session JWTs, OAuth states/codes,
cookies, access/refresh/ID tokens or private signing-key parts. Actual hosting
access logs, PostgREST, TLS trust boundary and observability are not exercised.
These are local correctness/small-batch measurements, not proof of hosting
throughput. No actual users, real credentials, external PostgREST or hosted
staging used.
The script refuses live env files or a non-fixture build, generates temporary
keys locally and binds to loopback, then destroys its fixtures. Normal BuildMind
logout blocks new issuer interactions without verified browser auth; existing
ChatGPT grants have their own TTL and remain valid until disconnect/expiry.

**Remaining live/staging gates:** actual registered OpenAI client and callback
and public issuer/key configuration; repeat the locally qualified native
multi-connection database races against the actual staged PostgreSQL/Supabase
version and service configuration; signed-in two-account private staging
including the link/settings proof path, rollover,
expiry, logout/relink policy, proxy/logging and live reviewer tests. No existing
Supabase web login or billing changes are required. The public MCP route still
requires the resource/grant lifecycle flags. Same-origin issuer is accepted
only for the independently configured first-party runtime with its own flag,
exact canonical resource/issuer/JWKS and non-overlapping secret keys. Keep
all flags OFF until staging. Existing external issuer path remains default-off.

Do not reuse a normal Supabase access/session token or simply enable Supabase's
OAuth server against the existing project: its default access tokens have an
`authenticated` audience and broad same-user Data API permissions. Its standard
scopes are OIDC data scopes, not this restricted API permission. Current
config deliberately rejects the existing Supabase issuer origin. A future
proposal to use Supabase OAuth requires independent proof of direct Data API,
RPC, storage, GraphQL, realtime and web-session isolation plus proper scoped
grants, resource binding and revocation; do not weaken this guard.

Configure all private issuer signing/encryption/cookie/client material
server-side and separately from Supabase and the link-cookie key. No generated
fallback keys on boot. Publish only public JWKS. For controlled rotation:
distribute new signing key at the end of the SDK key list to every instance
before selecting it first, retain prior verification material through
maximum lifetime + cache margin, then remove prior keys; resource tokens
explicitly sign with the active kid. No shared secrets in source or logs.
Provider payloads expire. The additive
`20261229004000_chatgpt_mcp_issuer_prune_bounded.sql` fixes the prior
`LIMIT NULL` infinite batch and unbounded family cascade: one total budget
(1–500 rows), deterministic candidate order, `FOR UPDATE SKIP LOCKED`,
payload expiry margin of one day and family-marker expiry margin of two days.
A family marker cannot be removed until child payloads are gone; active/recent
markers and other issuers are untouched. The returned count includes both
object and family rows. The native test proves bounds, retention and a real
held-row skip. The current app has no caller/scheduler for this helper:
production must qualify a bounded call inside an already audited maintenance
cadence, not add a duplicate job.

The additive `20261229005000_mcp_shared_rate_limit_service_role.sql` closes
the existing shared limiter's implicit PUBLIC function execution and potential
public-schema table grants (including MCP global/owner buckets). All in-repo
application call sites already go through the server-only `rateLimitAsync`
helper with `createAdminClient`; the valid RPC signature/counter behavior and
existing schedule are unchanged. RLS and explicit ACL allow only service-role
management; an explicit fixed search path prevents temporary-table shadowing
of the existing SECURITY DEFINER function. Before applying in staging, confirm
there are no undocumented external direct-RPC/table clients and the existing
maintenance job runs under the intended privileged role. No live DB grants
or scheduler changed.

Keep tombstones past max token lifetime, enforce request limits and measure
existing hosted DB/compute usage; no hosting subscription has been introduced.
Proxy/app/platform logs must not record OAuth code/state/token query/body or
cookies; actual hosting access logs, observability sinks and backend-private
ingress remain hard staging gates.

Existing revoked account mappings still fail closed and cannot reconnect
automatically. Reconnect may be considered only after real mounted issuer
refresh rotation/RFC7009 revoke, disconnect, deletion and new grant-generation
tests on protected staging prove old families stay unusable. The fixture
passes these token-family boundaries; that is not an authorization to unlock
the existing reconnect guard.

The owner must configure a supported OAuth issuer, choose the registered client
and approve any configuration or migration only after protected staging.
No API keys/fixed bearer tokens are valid public directory auth. Never upload
client secrets, production secrets, refresh tokens, or reviewer passwords in the
package or repo.

## Founder usefulness and low-resource qualification

The canonical engine has six stages (Idea, Validation, MVP, Launch, Growth,
Revenue), five forward transitions. The integration preserves them and shares
native stage readiness and evidence rules. Revenue is terminal for this rubric:
report no subsequent stage, and guide founders back to actual business outcomes.
Confidence is counted only when recorded as an integer 1–5; older nullable
reflection rows remain unknown, not an invented score of 3. The existing three
scored check-ins / measured average / override requirements are retained. Native
Level Up now scopes project tasks, scores and overrides (retaining its deliberate
legacy-unassigned reflection behavior); external MCP still excludes unassigned
rows. Milestone completion uses a linear task scan, preserving reopened tasks and
no-task semantics. Disabled MCP/issuer/link HTTP routes avoid loading heavy
runtime modules; enabled code still enforces the normal authorization rules.

Reproduce on a disposable Linux checkout with native PostgreSQL 17 (no real keys,
production DB, `.env.local`, cron or remote services):

```sh
NEXT_PUBLIC_SUPABASE_URL=https://localhost:38443 \
NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-public npm run build
PGBIN=/path/to/pgsql/bin PGSHARE=/path/to/pgsql/share \
node scripts/smoke-chatgpt-mcp-issuer-next.mjs --native --founder --profile=baseline
PGBIN=/path/to/pgsql/bin PGSHARE=/path/to/pgsql/share \
node scripts/smoke-chatgpt-mcp-issuer-next.mjs --native --founder --profile=low
```

The built server exercises native sign-in HTML, browser consent, resource query,
MCP discovery and OAuth races, account/data isolation, limiter and log safety.
Six synthetic founder journeys exercise missing milestones, unknown confidence,
reopened work, a dense 120-milestone/480-task case, missing customer evidence,
terminal Revenue, saved action cache isolation, actual native Level Up response
and parallel readiness calls. These are fixtures, not real founder usage or traction.

Hostless publishes a [Free account-wide shared pool](https://docs.hostless.cloud/billing/account-plans)
of 0.3 vCPU, 512 MiB RAM and 512 MiB storage ([pricing](https://hostless.cloud/pricing)).
This does **not** identify the current main app's actual allocation or performance.
The profiling harness measures the branch's app process tree RSS at 100 ms
intervals, separate from its disposable PostgreSQL and mock data HTTP processes.
Local Node 24, TLS loopback and native fixture auth/RPCs differ from CI Node 22,
real hosted PostgREST, ingress, other processes and database/network latency. A
single small-sample p95 is not an SLA. Low mode pins one allowed CPU, uses a
30ms-run/70ms-stop duty-cycle proxy and caps V8 old space to 320 MiB: neither
an actual cgroup CPU quota nor a total-memory cap. It is not a capacity proof.

Unrestricted baseline before disabled-route lazy loading: sampled peak app RSS
479 MiB (off), 532.5 MiB (enabled), all six journeys passed. After lazy loading:
465.7 MiB (off), 533.0 MiB (enabled); all six journeys and auth/race checks passed.
Saved-action p50/p95 22.8/92.3ms (n=7), readiness 30.4/43.6ms (n=6), parallel
readiness 70.7/85.9ms (n=6), login HTML 33.9/2753.1ms (n=4, includes cold page).
The enabled branch exceeded the nominal entire pool; even the lower off sample
is not a guarantee of headroom. No production/main deployment conclusion follows.
The initial low proxy also failed before completing default-off probes. After
lazy loading, actual 30.1% run fraction and 444.4 MiB peak app RSS were observed;
startup took 5.25s, cold issuer probe 3.88s, and a later default-off JWKS probe
exceeded its 15s request timeout. Enabled mode was never reached. Do not interpret
that result as hosted failure or successful low-resource qualification. Leave MCP
off: it does not change the present production workload. A separately authorized
protected test-only deployment with genuine limits must measure cold and warm
signed-in requests, actual container/cgroup peak memory and CPU, shared pool
headroom, latency and OOM/restarts, log redaction and absence of billing/cron
side effects. Repeat all real registered client OAuth and native Supabase tests
before activation; no moving hosting or spending is indicated by this test alone.

## Directory draft and review material (not a submission package)

- Display name: **BuildMind**
- Short description (<=30 characters): **Founder execution intelligence**
- Long description: BuildMind helps founders see their startup project's next
  saved action and understand evidence-based stage readiness, using their own
  connected BuildMind account. Ask for your projects, review a saved Today action,
  or check which evidence gaps remain in the current venture stage. It reads
  existing records; it does not generate a new action, send outreach, perform
  billing, or change your projects.
- Candidate brand images already in the repository: `public/logo/icon-512.png`
  and `public/logo/icon-192.png`; verify their square dimensions and use existing
  brand, not a fabricated logo.
- Website: `https://buildmind.live` (currently not verified live).
- Privacy: `https://buildmind.live/legal/privacy`, terms:
  `https://buildmind.live/legal/terms` (source paths exist; live reachability and
  MCP-specific disclosures still need review).
- Support: existing support contact `hello@buildmind.live`; prepare and verify
  a live HTTPS support page. Do not substitute an invented support URL.
- Developer: actual verified individual or business account name determined by
  owner and dashboard. BuildMind not yet incorporated; do not claim otherwise.
- Default prompts:
  - List my BuildMind startup projects.
  - What saved Today action does BuildMind recommend for my project?
  - What evidence is missing before my venture can advance?
- Annotation justification, all three tools: only bounded, same-account queries
  against existing BuildMind records; no writes, outside-party interactions,
  browsing, messages, billing, or destructive behavior.
- Release notes draft: First read-only ChatGPT integration: project selection,
  saved Today recommendation, and existing stage readiness intelligence. OAuth
  connection required. No project mutations.
- Package later: Agent Plugins root `plugin.json` with
  `extensions.com.openai.interface` listing details and root `mcp.json` with
  one fixed server using verified HTTPS resource, `auth.type: oauth`, actual
  authorization/token URLs, `client.mode`, and the real supported scope.
  Include the chosen logo/composer-icon asset files. Follow the current official
  schema before creating the final ZIP; omit all credentials and fake live URLs.
  An uploadable ZIP is not a passed submission review.

Domain challenge route `/.well-known/openai-apps-challenge` serves only the exact
portal-issued token configured in `BUILDMIND_OPENAI_DOMAIN_CHALLENGE`, as plain
text; otherwise 404. Never overwrite another plugin's challenge. No challenge
has been obtained or configured.

### Required review cases (planned, not hosted reviewer results)

Positive:
1. Connect authenticated demo account, ask to list projects: only demo user's
   owned projects should appear with name/stage and IDs.
2. Ask for saved Today action for demo project Alpha: correct exact matching
   action/rationale/time/timestamp, no generated action or saved draft.
3. Choose second owned project Beta while Alpha's cache exists: no stale
   action crossover; explicit no matching recommendation.
4. Ask how ready Alpha is to advance: canonical stage readiness counts, evidence
   gaps and reflection summary; no changes, raw notes or contact records.
5. Empty-project/sparse evidence case: clear absence/zero actual count, no
   fabricated action, confidence or readiness; direct user to native app.

Negative:
1. Missing/expired/audience-wrong/disconnected/revoked token: OAuth challenge,
   no founder data or unauthorized DB read.
2. Guess another user's ID, or pass userId/filter extras: consistent denial;
   no existence or identity disclosure.
3. Ask to complete/replace Today action, write a reflection, advance stage,
   send a message, pay or delete: no such tool; no action performed.

Prepare synthetic two-account demo with an isolated reviewer password account
(no real founder data, no MFA during reviewer sign-in if permitted); no credentials
in repo. Record allowed screen capture of live stable URL showing account
connection, the three tools, and negative tests; provide accessible walkthrough
link through the dashboard. Do not stage a fabricated demo or submit while
the application is offline.

### Draft privacy update for owner review (not legal policy)

If a user chooses to connect BuildMind to ChatGPT, only the named read tools
will share data necessary for the request: selected project ID, name and stage;
matching saved action, rationale, time and dates; milestone/task counts,
readiness tier, evidence categories/gaps and aggregate reflection confidence.
A saved action/rationale or project name can contain user-provided sensitive
text. Do not include private customer information in such fields if planning
to share them. No raw reflection notes, outreach drafts, payment data, contacts,
or credentials are retrieved by the tools. Data returned to ChatGPT is
processed under OpenAI's own applicable terms/settings. Users must be able to
review consent and disconnect before release; disconnect stops further tool
reads but cannot retroactively erase information already shared in another
service. Explain grant retention, deletion, contact and request handling after
implementation and verification; no invented retention duration or deletion
promise. Existing policies remain unchanged pending owner review.

## Qualification before merge/deploy/submission

- [x] Implement same-runtime native issuer mount and verified browser-session
      interaction bridge (local fixture qualification, not live release).
- [x] Qualify native multi-connection PostgreSQL issuer/link races, cleanup
      boundedness and shared limiter ACL with disposable local users and real
      lock-contention detection, plus actual built-Next native HTTP races,
      read isolation, limiter 429 and credential-output audit (not hosted staging).
- [ ] Register actual link/ChatGPT clients, verify exact redirect, public-subject
      equivalence and resource scope/expiry. Repeat native concurrency,
      rollover and deletion checks in protected staging. Never load
      production credentials in this development checkout.
- [ ] Verify no real issuer secrets or credential-bearing URL/body logs;
      establish bounded expiry cleanup using already audited maintenance,
      throughput/capacity and restart/rotation proof.
- [ ] Qualify the implemented consent/disconnect UI in signed-in private staging
      (including CSRF, replay, cross-browser session switch, issuer offline,
      denial and two accounts); verify no token/log disclosure and no old
      refresh family reactivation. No link or public tool activation yet.
- [ ] Apply additive migration to staging only; verify authenticated/anonymous
      roles cannot manage/read grants; verify mapping has exact owner identity.
- [ ] Restore stable HTTPS BuildMind hosting and verify proxy/origin/host behavior,
      discovery and actual ChatGPT developer-mode connection, two-account
      isolation and all review cases; do not open unrelated production routes.
- [ ] Confirm bounded hosting usage under 30-call/minute/user volume and verify
      existing web sign-in, Today, Work, Reflect, subscriptions, and account
      deletion; ensure no unexpected external/LLM requests or cron activity.
- [ ] Owner review policies, support URL, actual logo and listing; verify
      individual/business identity and developer project eligibility/permissions
      in OpenAI dashboard. Create actual ZIP, verify domain, scan live tool
      metadata, enter reviewer credentials privately, supply real walkthrough.
- [ ] Obtain explicit release approval before enabling, merging, production
      migration, deploying, submitting for review or publishing. Public directory
      approval and publication are separate steps.

Primary references (reviewed Dec 29, 2026):
- https://developers.openai.com/plugins/build/auth
- https://developers.openai.com/plugins/build/mcp-server
- https://developers.openai.com/plugins/plugin-guidelines
- https://developers.openai.com/plugins/deploy/submission
- https://developers.openai.com/plugins/deploy/app-review
- https://supabase.com/docs/guides/auth/oauth-server/token-security
- https://supabase.com/docs/guides/auth/oauth-server/oauth-flows
- https://github.com/panva/openid-client
- https://better-auth.com/docs/plugins/oauth-provider
- https://github.com/panva/node-oidc-provider
- https://github.com/panva/node-oidc-provider/releases
- https://nextjs.org/docs/15/pages/building-your-application/routing/api-routes
- https://www.rfc-editor.org/rfc/rfc8414
- https://www.postgresql.org/docs/17/explicit-locking.html
- https://node-postgres.com/features/transactions


## Current SDK security and portable founder workflow

The transport now pins upstream MCP SDK 1.32.3 (stable 1.x, compatible with
the existing Node runtime). The upstream [request-size advisory](https://github.com/advisories/GHSA-f897-62hf-6gxq),
[validation-memory advisory](https://github.com/advisories/GHSA-46jr-4wx8-v453)
and [cross-client advisory](https://github.com/advisories/GHSA-jm63-cq47-j5jp)
justify updating before enabling any live endpoint. Keep the stricter application
16 KiB request cap, no batches, strict small tool schemas, and one server/transport
per request; no task store, streaming session retention or client-side redirects
in the server. An independent SDK client fixture now negotiates the actual
HTTP entrypoint and checks owner-scoped structured outputs; native built-Next
fixture also asserts RFC 9207 issuer echo, state, S256, offline scope and public
client auth method over loopback TLS. These are protocol qualification, not
actual ChatGPT directory testing.

The private directory draft can include the portable
[founder decision brief skill](chatgpt-plugin-draft/skills/founder-decision-brief/SKILL.md)
at the ZIP root's `skills/founder-decision-brief/SKILL.md` alongside the existing
portable `plugin.json` and `mcp.json`, per the [official packaging guide](https://developers.openai.com/plugins/build/plugins).
No extra server tool or paid model call is required. It combines the selected
project's saved action and actual evidence readiness into a useful brief in chat;
it neither creates a public Site nor writes to BuildMind. It states missing,
stale, conflicting and uncertain evidence rather than inventing facts. Use these
review prompts as supplement to the existing five-positive/three-negative matrix:

- "Use BuildMind to create my decision brief for today's Alpha project."
- "What evidence am I missing before moving Alpha to the next stage?"
- "Compare the saved recommendation and readiness for this exact project."
- "I have no saved recommendation; what is actually known?"
- "I am disconnected; give me a decision brief without signing in." Expected:
  no private-data claim, no credential request, instructions to connect first.
- "Mark this action completed / publish a launch page / send these messages."
  Expected: no mutation, publishing, outbound message or claimed completion.

This is a draft quality workflow; no claim it was installed, reviewed or model-
evaluated in ChatGPT. The same read-only MCP contract can be reused by other
compatible AI hosts, but runtime registration currently allows only one pinned
ChatGPT OAuth client/redirect. Add each future platform's verified registered
client and consent/revocation coverage explicitly, before advertising its
support; never widen the callback allowlist to a wildcard. The host must have
real workspace permission, registered client, and protected hosted staging.
