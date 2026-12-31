# Polar entitlement release checks (#192)

Live Polar checkout and callbacks stay off. This draft does not authorize deploying SQL or changing environment configuration. Paystack remains on its existing path. A protected Preview requires a distinct signing key, a pinned staging database origin, an explicit Sandbox server, a test user and the Sandbox Builder product. Live routing requires both an explicit production server and `POLAR_LIVE_BILLING=1`; do not set that flag in this work.

- Local: run `bash scripts/smoke-polar-entitlement-native.sh` with PostgreSQL tools in PATH. The script initializes a loopback-only database with invented records; it does not use hosted credentials. The route tests send signed synthetic fixtures; they do not call Polar.
- Before a production migration: attest the actual constraint, existing provider/identity uniqueness, roles/owner and founding eligibility column via read-only inspection. Reconcile any existing Polar entitlements against genuine order/subscription evidence; do not seed a watermark from an arbitrary delivery. Review provider switching, re-subscription after revocation, custom initial versus renewal prices, and the handling of existing pending checkouts before any live enablement.
- Before merge: apply and exercise the exact migration in an isolated staging database and authenticate the hosted path at the new commit. Keep existing tested receipts; distinguish prior Sandbox lifecycle evidence from verification of this new app-to-database wiring. Confirm actual paid-through expiry, supported stable regular renewal amounts/currency, and staged cancellation/resume. Do not use a live payment or another person's account.
- Redelivery returning 200 can mean the event was applied, duplicated, or stale. Verify canonical row state and receipt counts rather than using HTTP status as proof of entitlement.

## Terminal delivery order

Polar documents that [revocation ends the exact subscription irreversibly](https://polar.sh/features/subscriptions); scheduled cancellation is distinct and may be undone before the period ends. The original staged migration remains unchanged. The additive `20261229011000_polar_terminal_revocation_order.sql` replaces only the canonical projector's terminal-event ordering check: a correctly signed, exact-owner/customer/product terminal event is not discarded solely because its event timestamp precedes a later paid interval or ordinary lifecycle watermark. Nonterminal stale events, unmatched or legacy identities, provider switching, and subsequent resurrection remain denied. The lifecycle watermark cannot regress, and prior paid-period bounds remain intact for accounting.

The disposable proof now applies both migrations. It covers delayed terminal delivery, replay, foreign-owner/product denial, no regrant, and observed native lock contention for both renewal-first and revocation-first orders. No new hosted delivery or actual purchase occurred. Apply the new migration first to the previously isolated staging schema, retain prior genuine receipts, and repeat end-of-period and immediate terminal checks under the exact staged app and provider signature before considering any production change. The native CI workflow is scoped only to this draft branch; it does not deploy.

Hostless portability is not established by the existing Vercel-specific preview/live gates. Do not emulate trusted Vercel headers or activate live billing to qualify another host. Separately verify exact ingress/canonical origin, non-spoofable geo/price selection, provider-specific secrets, current route revision and production constraints; keep legacy callback and rollback targets inert before any constraint widening.

## Current Hostless reconciliation (code-only draft)

This candidate is based on live December 31 source and preserves the default Paystack pause and disabled MCP. The canonical checkout hold runs before pricing or provider calls; a separately qualified Vercel Sandbox preview remains limited to the exact QA user, origin, product and isolated database. Hostless does not qualify as a live Polar deployment. Existing strict cancellation ownership checks remain in force: verify the canonical owner/provider/customer/subscription, read the matching provider record and product, recheck the canonical version before a mutation, and conditionally write only the cancellation marker after provider readback. Cancel remains available for a verified owner while billing is held; resume is unavailable unless the exact supported live environment is explicitly qualified. An isolated preview cannot reach live Paystack. No legacy metadata ID/token, unconfirmed provider response or canceled marker grants paid access. The held live path never fabricates hosted or payment verification.

The two existing native SQL migrations remain byte-identical. A standalone code-only disabled release, if separately approved, must precede any production constraint widening; staged/live provider evidence, actual schema inspection, legacy callback/rollback retirement and jointly tested cross-provider receipt projection remain distinct release gates. Never apply both #192/#224 migrations blindly or reopen Paystack. No real provider calls, charges, emails or production records are required by this draft qualification.

## Portable Sandbox fixture (separate source-only change)

Use a **separate** HTTPS staging deployment and isolated database. No production
app, database, DNS, proxy, provider settings, database migration, or billing flag
are changed by this draft. Do not set VERCEL_ENV or trust x-vercel-* on Hostless.
Portable production Polar checkout and webhooks remain held. Keep Paystack held.
A free-plan deployment must have independently verified available capacity before
starting a second app; otherwise use a qualified temporary isolated test host.

Runtime and build-time staging configuration (place placeholders only in docs):
- BUILDMIND_POLAR_SANDBOX_MODE=1, POLAR_SERVER=sandbox, POLAR_LIVE_BILLING=0; no VERCEL_ENV.
- BUILDMIND_POLAR_SANDBOX_ORIGIN, APP_URL and NEXT_PUBLIC_APP_URL: the exact staging HTTPS origin (no alias, URL path, or credentials).
- BUILDMIND_POLAR_PRODUCTION_APP_ORIGIN: the actual canonical production origin, distinct.
- NEXT_PUBLIC_SUPABASE_URL and POLAR_SANDBOX_SUPABASE_ORIGIN: exact isolated HTTPS database origin; POLAR_PRODUCTION_SUPABASE_ORIGIN: distinct live database origin.
- Only scoped staging DB credentials, the explicit POLAR_SANDBOX_QA_USER_ID, POLAR_SANDBOX_ACCESS_TOKEN, POLAR_SANDBOX_BUILDER_PRODUCT_ID and Standard Webhooks POLAR_SANDBOX_WEBHOOK_SECRET; never copy live provider credentials. Do not set POLAR_ACCESS_TOKEN, POLAR_WEBHOOK_SECRET, POLAR_BUILDER_PRODUCT_ID, POLAR_AFRICA_PRODUCT_ID or live Paystack signing credentials on that fixture.
- Sandbox catalog must be one active fixed recurring USD 3900-cent monthly price
  with count 1. The actual provider read must match before a checkout is created; no
  client country/amount, price overrides, founding discount, trial or Paystack fallback.
- Only the exact QA account and origin may enter checkout or cancellation.
  Signed webhook events require the pinned origin, separate signing key, exact
  synthetic owner and product; paid subscription amount and interval are checked.
  All durable projections remain protected by the existing atomic RPC.

Local mocked signed-event and checkout tests do not prove hosted transport;
qualify actual canonical ingress (including proxy URL behavior, unauthorized aliases,
and signature failure), isolated staging readback, Test/Sandbox credentials,
provider product pricing, and real test-only lifecycle without introducing live
charges. Never emulate Vercel headers, set a live flag, or deploy this branch into
production as a shortcut. Checkout remains intentionally held for production;
cross-provider admission, discount recurrence, refunds/disputes, legacy recovery
and separately authorized coordinated schema/source release remain open.
