# Protected one-time hosted MCP acceptance

Test-only child of `9bce5ca715f09093b0675365815c7d96bc9c6703`.
No app runtime, dependency, schema, billing, deployment flag or production
branch changes. Do **not** push before independently verifying owner-approved
environment protections. This is not public deployment or directory submission.

## Setup, approval and security

* Confirm BuildMind Staging project `aivqbmgecuwrhwqstnbz` is Free, test-only,
  contains the six already-applied reviewed migrations and stronger unchanged
  limiter, and has no competing staging MCP service, outbound job or trigger
  that can act on synthetic accounts. Inspect relevant catalog trigger
  definitions without reading existing private data. Stop if uncertain.
* Create exactly one temporary GitHub environment
  `mcp-staging-http-20261230-final`. Restrict to exact branch
  `test/mcp-hosted-staging-http-20261230-final` (no wildcard, tag or fork);
  require owner review and block administrator bypass. If self-review
  prevention is enabled, use a distinct authorized initiator; do not weaken
  approval. Verify protections **before push**.
* Add environment variables `BM_STAGING_APPROVED_SHA` (exact reviewed child
  commit SHA) and `BM_STAGING_PUBLISHABLE_KEY` (modern staging
  `sb_publishable_...`; public by design). The owner personally creates a new
  **revocable** staging `sb_secret_...` key named
  `mcp_staging_http_20261230_final` (Supabase requires lower-case letters,
  digits and underscores), then privately pastes it directly into the
  exact GitHub environment secret `BM_STAGING_TEMP_SECRET`. Never use
  existing keys, legacy JWT service-role keys, production keys, chat,
  assistant clipboard extraction, screenshots of revealed values,
  repository-wide secrets or files. The new key bypasses staging RLS and is
  broad staging admin access; GitHub's encrypted secret persists until
  deletion, so owner approval must specifically cover this temporary storage.
  Verify the credential **name only** under this environment's
  **Environment secrets** section, exactly once; it must be absent from
  **Environment variables**, which should list only the approved hash and
  publishable key. Do not inspect, reveal or copy the value to verify its
  presence. If placed in variables, revoke the key and remove that variable;
  never fall back to the vars context for a service key.
* Validate exact commit and branch, restricted environment, secure credential
  entry and absence of alternate workflows referencing that environment.
  Then push only the exact reviewed commit. Owner approves only that
  queued run's exact head/ref; no retries. Standard GitHub-hosted public repo
  runners are free. The job uses a patched Node version, pinned actions,
  lockfile, no cache/artifacts, no provider secrets, no persistent checkout
  credentials, a network-free built-in shell check of secret presence and
  modern format before install/build (fixed pass/fail output), no service
  secret in installation/build, a final bounded
  secret-bearing test subprocess and fixed log labels. Trusted dependencies
  and runner are required; gating is not an egress firewall. No new public
  endpoint, hosting, provider spend, payment or OpenAI registration.

[GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments),
[GitHub free public-repository standard runners](https://docs.github.com/en/actions/concepts/billing-and-usage),
[Supabase revocable API keys](https://supabase.com/docs/guides/getting-started/api-keys).

Read-only preflight (exact staging SQL editor only): review all functions,
not merely trigger names, before approving fixture creation:

```sql
SELECT t.tgrelid::regclass AS table_name,t.tgname,t.tgenabled,p.oid::regprocedure AS function_name,md5(p.prosrc) AS digest
FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
WHERE NOT t.tgisinternal AND t.tgrelid IN
 ('auth.users'::regclass,'public.projects'::regclass,'public.milestones'::regclass,
  'public.user_behavior_state'::regclass,'public.project_stage_evidence'::regclass,'public.ip_rate_limits'::regclass);
SELECT extname FROM pg_extension WHERE extname IN ('pg_cron','pg_net','http');
SELECT count(*) AS existing_global FROM public.ip_rate_limits WHERE key='mcp-issuer:global';
```

## Qualification

Two deterministic confirmed synthetic `.invalid` accounts (Admin createUser,
no email), real GoTrue password sign-in via existing SSR cookie package,
verified signed browser sessions, authenticated/anonymous PostgREST role
checks, two owner projects, one saved recommendation, one milestone and
one synthetic evidence judgment. No generation or provider calls.
Both owners complete actual app link and explicit OAuth consent through the
built loopback HTTPS Next app. Existing MCP SDK negotiation, owner-scope,
wrong browser account/session/origin, exact recommendation, missing data,
readiness evidence and peer isolation, disconnect, concurrent consent and
refresh/code replay are tested. The external ChatGPT callback is inspected
only, not contacted. The staging adapter allows only the exact test origin
Auth/REST endpoints, no redirects. Existing synthetic tests use mocked
Supabase; only this protected run proves actual hosted GoTrue/PostgREST.

No preexisting fixed `mcp-issuer:global` limiter or loopback issuer rows
may exist; refuse before fixture writes. Only exclusive inactive stage is
allowed because the exact app uses a shared global limiter. Cleanup of new
global windows is scoped by the preflight-empty key and run start time.
No changes to existing limiter ACL or other keys.

## Cleanup — mandatory even after failure/cancellation

Immediately remove exact environment secret, revoke/delete only the new
named staging secret, verify absence. Do not touch any existing key, the
publishable key, prod or billing. The fixture uses deterministic IDs and
protected marker `buildmind_staging_fixture`, verifying exact email and
marker before deletion, recovering a lost create response by exact ID. It
never enumerates other accounts. A killed runner can interrupt cleanup:
independently audit the exact run in staging SQL Editor. Replace only
`RUN_ID_HERE` with numeric workflow run ID (first attempt). Query returns
only counts. If any is nonzero, inspect only exact marker/ID, clean confirmed
synthetic rows under approved scope and recheck; do not indiscriminately
delete by email suffix or age.

```sql
WITH markers AS (SELECT 'bm-mcp-'||'RUN_ID_HERE'||'-1' AS run),
names AS (SELECT run,unnest(ARRAY['user-a','user-b','project-a','project-b','milestone','evidence']) AS kind FROM markers),
hashes AS (SELECT run,kind,encode(sha256(convert_to(run||'-'||kind,'UTF8')),'hex') AS h FROM names),
fixtures AS (SELECT run,kind,(substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-a'||substr(h,18,3)||'-'||substr(h,21,12))::uuid AS id FROM hashes),
owners AS (SELECT id FROM fixtures WHERE kind LIKE 'user-%'),
projects_f AS (SELECT id FROM fixtures WHERE kind LIKE 'project-%')
SELECT
 (SELECT count(*) FROM auth.users WHERE id IN(SELECT id FROM owners) OR raw_app_meta_data->>'buildmind_staging_fixture'=(SELECT run FROM markers)) AS auth_users,
 (SELECT count(*) FROM public.projects WHERE id IN(SELECT id FROM projects_f)) AS projects,
 (SELECT count(*) FROM public.milestones WHERE id IN(SELECT id FROM fixtures WHERE kind='milestone')) AS milestones,
 (SELECT count(*) FROM public.user_behavior_state WHERE user_id IN(SELECT id FROM owners) AND key='today_action_cache') AS cache,
 (SELECT count(*) FROM public.project_stage_evidence WHERE id IN(SELECT id FROM fixtures WHERE kind='evidence')) AS evidence,
 (SELECT count(*) FROM public.chatgpt_mcp_issuer_accounts WHERE user_id IN(SELECT id FROM owners)) AS subjects,
 (SELECT count(*) FROM public.chatgpt_mcp_grants WHERE user_id IN(SELECT id FROM owners) OR issuer='https://localhost:38445/api/mcp-issuer') AS grants,
 (SELECT count(*) FROM public.chatgpt_mcp_link_attempts WHERE user_id IN(SELECT id FROM owners) OR issuer='https://localhost:38445/api/mcp-issuer') AS attempts,
 (SELECT count(*) FROM public.chatgpt_mcp_issuer_families WHERE user_id IN(SELECT id FROM owners) OR issuer='https://localhost:38445/api/mcp-issuer') AS families,
 (SELECT count(*) FROM public.chatgpt_mcp_issuer_objects WHERE user_id IN(SELECT id FROM owners) OR issuer='https://localhost:38445/api/mcp-issuer') AS objects,
 (SELECT count(*) FROM public.ip_rate_limits WHERE key='mcp-issuer:global' OR key IN(SELECT prefix||owners.id::text FROM owners CROSS JOIN unnest(ARRAY['mcp-read:','mcp-link:','mcp-issuer:browser:']) AS prefix)) AS limiter;
```

All 11 counts must be zero. Remove only the temporary GitHub environment
after verifying secret revocation and independent cleanup. Preserve previous
staging QA data/history. This job never authorizes stable public HTTPS,
registered ChatGPT callback, identity verification or directory submission.

## Failed prior run diagnosis (not authority to rerun)

Owner-approved run 52791426867 attempt 1, exact commit
`8275b716cd70d3bb1bd92b245d7b392ee890849d`, passed source guard, five
no-network tests and secret-free build (162/162). The final step failed
before fixture initialization. Its GitHub Actions environment metadata
showed `BM_STAGING_TEMP_SECRET` empty. No actual value was retrieved or
inspected. The original entry point reproduces exit 1 with dummy
public configuration and an empty dummy secret before any network call.
[GitHub documents](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)
that an unresolved secret expression returns an empty string. Same-repo
owner-triggered push, first attempt, correct environment and exact workflow
secret expression were confirmed. Why the context was unresolved remains
unknown; a visible name alone does not establish its secret section.
This was not a verified invalid key or MCP protocol failure.

The staging key was revoked, all 11 independent exact fixture counts were
zero, and the temporary GitHub environment was removed. No new credential,
workflow run, repository push or deployment is authorized by this local
diagnostic patch. The finite pre-init codes distinguish missing or malformed
configuration from later runtime phases without emitting raw exceptions or
values. The early and final shell checks fail closed on empty secret values;
no secret is provided during dependency installation or build.
This mobile candidate is prepared with an isolated, practiced encrypted secret
row and fail-closed unapproved SHA variable. It requires independent owner
approval before any real credential, approved SHA, branch push or workflow.
The original failed run is never rerun.

## Mobile acceptance attempt and local-only startup correction

Owner-approved mobile run 52815307112 (commit
`4513739ba16a06f8893ee11efacf751e698b7435`) passed exact source,
encrypted credential presence/modern format, locked install, all eight prior
dummy tests and secret-free production build. It advanced past hosted
fixture setup: real GoTrue synthetic owner creation, verified password login,
distinct signed sessions, SSR cookie/getUser/getClaims, owner/peer RLS,
anonymous/grant ACL, saved fixture writes. Its final fixed failure phase was
`default-off HTTP`. The source startup contract explains this: production
instrumentation requires a nonempty GROQ_API_KEY, but the hosted child
explicitly omitted it, unlike the synthetic child. No real provider key is
needed or permitted by the staging harness.

The private test-only correction supplies only an invalid fixed sentinel to
the child, never an inherited provider key, disables Next telemetry for this
child and loads a test-only fetch/socket guard restricting requests to the
exact staging HTTPS host and the fixed loopback test ports. Other destinations
are refused before connection and a finite marker causes test failure even
if swallowed upstream. This is a deliberate application-process guard, not
an OS-level network firewall; no real provider/API credentials are provided.
Existing staging secret-context and owner-review gates remain.

The mobile attempt's temporary staging key was independently revoked,
both existing default keys preserved, and all eleven exact fixture-category
counts verified zero via separate read-only SQL. No rerun is authorized.
The temporary environment deletion requires owner reauthentication. This
local-only patch is not a runnable retry: future testing requires a
new immutable child commit/ref/environment, exact staging schema preflight
after any unrelated migration, updated file/parent allowlist and fresh owner
approval. Preserve the default-off production behavior and do not add a
real key merely to satisfy a startup test.

Local reproduction built the exact candidate with only nonsecret loopback
public configuration (162/162 pages). Its actual first issuer-JWKS HTTPS
request returned 500 without the sentinel and captured instrumentation
reported the missing required Groq variable; the process remained running.
With the invalid sentinel and loopback-only egress guard, all seven
default-off HTTPS checks passed: JWKS, metadata, MCP, link POST and callback
404; login 200; signed-out settings 307 to login. No forbidden outbound
attempt marker was observed. This does not qualify the later enabled
hosted OAuth phases or a registered public ChatGPT connector.
