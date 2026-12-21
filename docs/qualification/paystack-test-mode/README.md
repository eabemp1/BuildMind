# Paystack Test Mode qualification

This directory contains offline fixtures for reviewing BuildMind's one-checkout-attempt guard. It does not add a production migration, webhook, checkout route, workflow, or provider configuration. Every account, reference, host, and marker in the test source is fictional. No provider credentials are needed. The checkout fixture uses an injected fake transport and only reserved `.invalid` hosts.

## Run the offline checks

From this directory:

- `node --test initializer.test.mjs` — exercise 25 mocked checks, including two simultaneous requests, ambiguous timeout without another POST, incorrect account/plan/currency, missing reservation, response reference mismatch, and safe callback behavior. These tests do not exercise hosted authentication, provider signing, or a real transaction.
- `python3 test_reservation_native.py reservation.fixture.sql` — requires Python 3, and PostgreSQL `initdb`, `pg_ctl`, and `psql` on PATH, plus a writable temporary directory that permits private Unix sockets. The harness starts its own database, binds no TCP listener, discards inherited PostgreSQL connection settings, and stops the temporary cluster on exit. Never apply the fixture SQL to an existing application or hosted database. It tests an exact reference pin, restricted execution, duplicate prevention across independent DB sessions, rollback, and unchanged foreign rows. The Python harness passed a syntax check; the SQL and concurrency checks have not yet run on native PostgreSQL.

## Hosted acceptance remains separate

1. Qualify the native reservation in a disposable database before any hosted change.
2. Keep the existing receiver dormant until the reviewed staging-only receiver can authenticate the exact Test Mode signature, avoid fallback on invalid signatures, and prevent cross-account writes. Do not weaken project-wide authentication. A return page does not prove a payment.
3. From the authorized Paystack dashboard or supported API, send a genuine [Test webhook ping](https://paystack.com/docs/api/webhook-endpoints/#ping-webhook-endpoint). Verify the nested success result and actual 2xx receiver status; confirm it left receipts and entitlements unchanged. See [Supabase per-function configuration](https://supabase.com/docs/guides/functions/function-configuration) for the gateway distinction.
4. Only after those gates, make one authorized Test Mode checkout. A missing response is not permission to retry with another reference. Verify the original reference, exact test account and transaction details against the isolated receipt and Builder entitlement. Check renewal and cancellation separately.

Neither the hosted payment nor release readiness is demonstrated by these fixtures. Do not enable live checkout or change production billing from this package.
