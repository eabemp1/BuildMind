# Portable BuildMind staging candidate

This image is a host-neutral **initial staging** recipe, based on the qualified Node 22/glibc OCI recipe in ../oci. It retains the Next.js server and Supabase data model. The current app build does not require private build arguments. Keep production DNS, subscriptions, database and job owners unchanged.

## Validate without deploying

Run from repository root:
```sh
node --test deploy/oci/staging-guard.test.mjs deploy/portable/*.test.mjs
```
Use a clean checkout, isolated test Supabase and explicitly approved preview origin. The build records only public browser settings; the runtime guard rejects mismatches, canonical origin, privileged public identifiers and forbidden side-effect credentials. Never use live data, production keys or paid APIs. Use the hosting, TLS, header, auth, billing hold and rollback requirements in [the existing staging checklist](../oci/README.md). An identity check for the Supabase project remains mandatory.

For a private operator-run checkout on one's own Linux machine, set public build settings and isolated runtime keys in a protected file outside the checkout (see ../oci example). Run:
```sh
export BM_ENV_FILE="$HOME/.config/buildmind/stage.env"
chmod 600 "$BM_ENV_FILE"
docker compose --env-file "$BM_ENV_FILE" -f deploy/portable/compose.yaml config --quiet
docker compose --env-file "$BM_ENV_FILE" -f deploy/portable/compose.yaml up -d --build
docker compose --env-file "$BM_ENV_FILE" -f deploy/portable/compose.yaml ps
```
Only loopback port 3000 is published. The container's health check confirms HTML liveness only. The separate `node deploy/portable/check.mjs http://127.0.0.1:3000` requires push status ok and a recent batch; expect failure when push credentials are correctly absent. Do not turn on real push to make it green. Require private HTTPS, signed-in cross-account/project tests and rollback rehearsal before promoting. A managed Docker service must provide equivalent private ingress and header sanitization; do not assume the provider's default proxy supplies them.

## Scheduler

The detached Node module reads the checked-in Vercel UTC manifest (20 rows, 19 paths, 108 weekly slots), rejects duplicate/unsupported schedules, only calls allowlisted local HTTP paths in its tested future run mode, rejects redirects, does not retry, and excludes billing reconciliation. The startup wrapper **only permits off (default) or observe** and rejects any cron credential and run allowlist. Observe logs due paths without requests; no external work is triggered. The run-mode unit tests use fake responses only. A best-effort single-process clock is not a durable scheduler; downtime misses jobs and overlapping replicas can duplicate jobs. Before authorizing active scheduling in a future release, audit and disable all old scheduler owners, add durable per-path claims and recipient dedupe, verify idempotency and policy for every handler, and review the credential admission path separately. No live scheduler cutover is included.

The existing OCI recipe continues to work and is not modified by this branch. Do not use either staging recipe for production billing until the original trust, country/price parity and signed callback gates pass.
