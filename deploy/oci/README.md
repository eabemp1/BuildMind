# OCI staging candidate (not a release)

BuildMind's existing Next.js application remains the source of truth. This folder is an isolated **staging-only** deployment recipe; it creates no cloud resources, schedules, database changes, or production traffic. Do not use it for production until the checkpoints below pass and an explicit cutover is approved.

## 1. Confirm free infrastructure before creating it

Oracle's current [Always Free resource documentation](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) lists a tenancy-wide total of **2 Ampere A1 OCPUs and 12 GB RAM**, equivalent to 1,500 OCPU-hours and 9,000 GB-hours monthly, in the tenancy's home region. The older 4 OCPU/24 GB figures are not the current guarantee. It includes 200 GB combined boot/block volumes, five volume backups and 10 TB monthly outbound transfer. Verify console eligibility, remaining quota, shape capacity and $0 recurring estimate before provisioning. If capacity is unavailable, stop rather than upgrading or provisioning a billable resource. Oracle may reclaim idle instances; do not create artificial load. Keep a reproducible build and backups.

Suggested initial machine: one Always Free `VM.Standard.A1.Flex` with 2 OCPUs, 12 GB RAM, 50 GB boot, Ubuntu LTS Arm64, home region. The 1GB E2 micro is not the initial build target. Use a dedicated staging compartment/network and SSH key (no password login). Only allow SSH from the approved operator IP. Keep TCP 3000 blocked externally in OCI NSG/security list and Linux firewall; initially bind it to loopback only. Do not grant admin access or expose the Docker control socket. OCI capacity, account tier, tenancy and instance were not verified by this recipe.

## 2. Create isolated staging access

Keep Supabase hosted and unchanged. Use a separate staging project with its own non-production auth, database, RLS, fixtures and least-privilege keys. Never import live user data, apply SQL or mutate the production project. Verify the project's migrations independently, not by assuming the repository's migrations describe the live database. Obtain a dedicated QA Groq credential within its free quota. Do not enable live payments, transactional email, push, QStash, provider webhooks or scheduled jobs. The first-stage runtime guard refuses private billing, email, push, QStash, cron and optional paid-inference credentials, and rejects known public build/runtime mismatches. This is defense in depth, not proof that a supplied Supabase project is non-production; independently confirm its identity. Put secret values in `/etc/buildmind/staging.runtime.env` outside the repo with mode 0600, accessible only to the deploy operator. Never paste them into chats, commits, build arguments or shell history. Use the sample variable names in this tree; fill secrets through an approved secure path.

Use a separate staging origin for accurate secure cookies and redirects. Do not change the canonical site's DNS. DNS and TLS setup for a QA subdomain, its exact callback allowlist in the isolated Supabase project, OAuth and any other provider must be independently approved. The `NEXT_PUBLIC_*` values are inlined at Next build time: verify exact build/runtime equality, especially Supabase URL, public anon key, app origin and flags. Never pass privileged service-role keys as `NEXT_PUBLIC_*`. Before image build, inventory every current public feature flag in the selected application source with `git grep -o -E 'NEXT_PUBLIC_[A-Z0-9_]+' -- app components lib middleware.ts instrumentation*.ts | sort -u`; reconcile the intentional set against approved staging flags and update the Dockerfile explicitly if needed.

## 3. Build the immutable candidate (operator-run only)

On a verified Arm64 VM with Docker installed from its official package repository, check `uname -m`, `docker version`, available RAM/disk and the exact git SHA. Do not auto-deploy every branch push. Build the approved full commit after checking a clean checkout. The Docker build runs the isolated guard unit tests. Using environment variables populated securely in the operator shell, pass only intentionally public build values by name:

```sh
git status --porcelain
REV="$(git rev-parse HEAD)"
docker build -f deploy/oci/Dockerfile -t "buildmind-stage:$REV" \
  --build-arg NEXT_PUBLIC_SUPABASE_URL \
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY \
  --build-arg NEXT_PUBLIC_APP_URL \
  --build-arg NEXT_PUBLIC_DISCOVERY_ENABLED \
  .
docker run --rm --entrypoint node "buildmind-stage:$REV" \
  -p 'process.arch+" "+process.version'
docker run -d --name buildmind-stage --restart unless-stopped \
  --env-file /etc/buildmind/staging.runtime.env \
  --cap-drop ALL --security-opt no-new-privileges \
  --log-opt max-size=10m --log-opt max-file=3 \
  -p 127.0.0.1:3000:3000 "buildmind-stage:$REV"
curl --fail --max-time 15 http://127.0.0.1:3000/
```

The staging public URL must be an HTTPS origin without a trailing slash. Public build and runtime settings must match, including the default Discovery flag of 0. Add intentionally approved public build args only when required by the test. Do not assume missing native modules will download at runtime; validate `npm ci` and the build natively on A1. This uses Debian/glibc and Node 22 to align with CI; the root repository Dockerfile's Node 20/Alpine path was not qualified for Arm. Retain the normal `next start` path and generated OCR assets; standalone output can be evaluated later, not silently switched. Inspect safe status/logs and record image digest, source SHA and resource use without dumping the container's environment. Do not treat a 200 from `/api/health` as proof of a healthy database/job pipeline; it is a redacted push-status response and can return 200 while degraded. A private SSH forward is useful for initial smoke only, not final HTTPS authentication evidence.

## 4. HTTPS QA and proxy parity

Start from the example Caddy config only after substituting the approved non-production hostname and QA operator CIDR. Review `caddy validate --config /etc/caddy/Caddyfile`; then independently verify deny behavior from an unapproved source, TLS, redirects, auth callback and browser cookies. Caddy should be the directly reachable proxy (80/443 for TLS only); no CDN or arbitrary trusted forwarded headers. Application port 3000 stays loopback-bound. Validate no user-supplied Vercel country/city/IP or incoming forwarding value reaches the application; an ordinary proxy must not inherit Vercel's original trust boundary. For evidence, a forged country in a request to `/api/pricing` must not change the quote and a forged IP must not change its rate-limit bucket. The QA proxy initially blocks billing mutation, payment webhooks, cron and explicit external notification routes. Keep real provider keys absent as a second safety layer. Do not open callbacks to the public internet merely to make tests pass.

**Production blockers found in the current code:** `app/api/pricing/route.ts`, `app/api/billing/checkout/route.ts`, `app/api/user/geo/route.ts`, and `app/api/founder/detect-country/route.ts` assume Vercel's geo headers. `lib/server/rateLimit.ts` accepts Vercel-provided IP headers and falls back to externally spoofable forwarding data if the new proxy is not restrictive. Discarding these headers restores security, not regional pricing, geo or timezone parity. Before production checkout is enabled, introduce and qualify a trusted geo mechanism or safe explicit country confirmation with a server-controlled billing price decision; quote and checkout must match for Ghana, international and unknown country. Until then billing stays disabled on Oracle. Review any existing Vercel-only callback URLs and `lib/queue/index.ts`'s use of the public origin. The first-stage guard intentionally rejects all cron secrets and provider callback keys: later approved sandbox-specific verification will need a separately reviewed, narrower admission path; don't bypass the guard. Test streaming responses through Caddy with no buffering. Test OCR/static assets, password reset, email confirmation, OAuth redirects, and PWA/service-worker update. Use a stage-only provider callback and signed event, not a live credential or payment.

## 5. Jobs and qualification gates

The exact checked-in scheduler inventory lives in `vercel.json` (20 entries, including push twice and Friday weekly report; evening check at 18:00 UTC). Build an inventory first:
```sh
node -e 'for(const {schedule,path} of require("./vercel.json").crons) console.log(schedule, path)'
```
This is a listing only. Vercel, Render's weekly report, Supabase pg_cron, and external QStash schedules must be audited before a single replacement scheduler is enabled. Do not install cron entries yet. Later, use one UTC scheduler with exact methods, authenticated loopback requests, per-job non-overlap locks, bounded timeouts, no automatic retries for side-effecting jobs, and redacted outcome logging. Transfer jobs only after confirming old owners disabled; check database receipts, pending work, duplicates and notification suppression. For QStash, use isolated staging endpoint and signing keys only; confirm signature verification and disable production queues. Keep provider callbacks dormant until the existing billing release gates are independently satisfied.

Minimum signed-in QA:
- Complete normal and streaming Today paths; two projects, exact displayed action, check-in/Reflection order, replace/swap identity and cache isolation; no stale cross-project evidence. Run pending PRs' actual test cases.
- Validate onboarding with each blocker, Discovery/experiment outcomes, correction/withdrawal/replay and projectless cases; verify feature flags, no unintended external action.
- Confirm no secrets in image metadata or static bundle, no prod endpoint in stage bundles, no public application port, no forwarded-header injection. Password reset, auth, static asset and service worker tests must pass.
- Keep billing disabled; prove held routes and no staging-to-live writes. Retain Paystack Test Mode and Polar Sandbox gates separately, including cancellation proof and one-attempt admission.
- Log exact revision/image, local tests, full CI, Arm64 startup, remote TLS and independent QA readback; report unresolved gates honestly.

## 6. Rollback and cutover

Only after signed-in stage validation and approval, draft a production-specific recipe with live Supabase configuration protected, complete pricing/geo trust fix, auth and provider callback inventories, explicit cron ownership transfer, confirmed live billing hold and route checks, and reviewed DNS + rollback sequence. Retain a previous known-good immutable image (record digest), backup the boot volume and preserve secrets securely outside the image; verify restart with backups. Never assume the paused Vercel deployment provides an available rollback target. Stage and production remain isolated; use same A1 host only if measured resources support safe separation. DNS changes last, release approval separate. If verification fails, restore the old image on Oracle or halt traffic safely; do not improvise billing changes.
