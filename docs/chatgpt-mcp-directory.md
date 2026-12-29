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
  status claim. A saved action can be stale; check its date and visit Today to refresh.
- `get_project_stage_readiness`: call the existing `computeStageProgress` and
  `computeStageReadiness` engines using only the selected project's own milestones,
  tasks, typed evidence and recent reflection aggregates. No raw reflections, artifact
  links, milestones' private titles, explicit MRR, or cross-project data. Deliberately
  excludes legacy unassigned reflections (which can differ from some native views),
  and refuses incomplete/failed or oversized query results rather than inventing
  a readiness assessment. This is advice, not a stage change.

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

**What is NOT implemented or verified:** a real dedicated authorization server
deployment/configuration, ChatGPT-facing authorization-code/token issuance,
refresh-token rotation and issuer-side revocation lifecycle, public-subject
equivalence across the two client registrations, reviewer account, live URLs,
real resource/audience issuance, native concurrent PostgreSQL/staged browser
verification, and public release review. This is an actual account-link client
and grant lifecycle, not a complete authorization server. The two client IDs
must be distinct. OIDC issuers may use pairwise subjects; require verified
public subject equivalence between the link client's ID token and the ChatGPT
client's access token for the same account. Discovery must advertise public
subjects but this alone is insufficient to prove the actual registrations use
the same subject. Do not enable the public MCP tool endpoint until independently
verified. Keep `BUILDMIND_MCP_ENABLED`, `BUILDMIND_MCP_ISSUER_ISOLATED`,
`BUILDMIND_MCP_ACCOUNT_LINK_ENABLED`, `BUILDMIND_MCP_LINK_PUBLIC_SUBJECT_VERIFIED`
and `BUILDMIND_MCP_GRANT_LIFECYCLE_VERIFIED` off by default; flags cannot prove
isolation. Staging can qualify account linking independently with tools off.

Do not reuse a normal Supabase access/session token or simply enable Supabase's
OAuth server against the existing project: its default access tokens have an
`authenticated` audience and broad same-user Data API permissions. Its standard
scopes are OIDC data scopes, not this restricted API permission. A resource-specific
issuer (can be implemented on the existing runtime if it remains within the
operating budget, or a separately proven zero-additional-cost solution) needs to
issue only dedicated resource-bound tokens. Current config deliberately rejects
the existing Supabase issuer origin. A future proposal to use Supabase OAuth
requires **independent** proof of direct Data API, RPC, storage, GraphQL, realtime,
and web-session isolation plus proper scoped grants, resource binding, and
revocation; do not weaken this guard as a shortcut.

For remaining issuer work, select an audited OAuth authorization server that
supports the exact resource audience, signed RFC 9068 access tokens, OAuth 2.1
authorization-code flow with S256 PKCE and exact registered ChatGPT redirect
URIs, rotating refresh credentials and revoke/terminate grants. Do not replace
or migrate the existing Supabase authentication. An issuer running on the
existing runtime with a verified durable adapter, or another proven
zero-additional-cost option, remains a separately evaluated step. A full AS
implementation with a bespoke cookie/session bridge was deliberately not
added in this branch. Register the distinct link client with a public subject,
exact callback URL and client_secret_basic; server-only config must contain
the registered secret and a random 32-byte encrypted-cookie key. Verify
cross-client subject equivalence with two synthetic accounts, no email-based
linking. Set access-token issuance after consent; never accept tokens minted
before the account grant. Before production, implement issuer-side refresh
revocation and rotation, deny all old refresh families even after account
deletion, and revisit reconnect explicitly. Use proxy log configuration that
does not capture OAuth query/body secrets and no-referrer responses; never
record provider code/state/tokens in application logs.

The owner must configure a supported OAuth issuer, choose the registered client
and approve any configuration or migration only after protected staging.
No API keys/fixed bearer tokens are valid public directory auth. Never upload
client secrets, production secrets, refresh tokens, or reviewer passwords in the
package or repo.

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

- [ ] Provision/configure real isolated OAuth issuer and exact registered
      confidential link + ChatGPT clients. Verify matching public subject
      for the same account, authorization code/PKCE and token issuance after
      explicit consent, resource/scope/expiry, provider refresh rotation
      and revocation. Never load production credentials.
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
