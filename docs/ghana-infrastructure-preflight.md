# Ghana test infrastructure preflight (no payments)

Based on detached QA diagnostic a5ce8b1d2d6f05a48f96da30a15b3c61720e5720
and last real test attempt 52238ba5df5187f72dbfe444cb32010be4385b92
(run 53141822043/job 164561124207). Last test reached native Auth and proxy
construction, then held before build. Exact reason unknown; parser defect was
reproduced offline, not confirmed as incident cause. Earlier 409 is separate.
No actual branch or held product PR is changed.

This isolated branch has no merchant environment, no secret inputs, no
Paystack/Polar provider transport, and no payment API calls, no checkout,
no real owner, no real data, no production or shared staging resources.
Three sequential jobs:
1. Hermetic parser, guard, diagnostics, schema check, local lifecycle and
   real localhost-only restricted proxy/HMAC tests. Failures prevent later jobs.
2. Real native isolated Supabase Auth/REST/schema and exact Next production
   build on loopback with the prior pinned Supabase CLI. One synthetic free
   owner, SSR login, read-only billing status, synthetic signed ping against
   the local paused webhook and invalid-signature rejection, empty ledgers,
   owner cleanup and stack destroy. No tunnel points at this app. Runtime
   fetch is exact loopback-only, with redirects forbidden. The only signing
   value is a random synthetic HMAC in memory, not a provider key.
3. Separate fresh runner: exact pinned cloudflared executable and identical
   quick tunnel launch, with no account/domain/credentials or paid service.
   Public ingress is only the restricted proxy to a one-purpose synthetic
   HMAC ping listener, NOT a BuildMind app, DB, Auth or mutation endpoint.
   [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/concepts/)
   is temporary and anonymous, with no persistent account route; official
   [Wrangler docs](https://developers.cloudflare.com/workers/wrangler/commands/tunnel/)
   state it is free. Do not print URL, synthetic HMAC, marker or raw process
   logs. Advertised hostname alone is not readiness: bounded unsigned ping
   must return 401 AND increment exact proxy counter, then denial probes
   for unrelated/checkout/verify routes and tampered signature, then one
   valid signed ping with random marker. No automatic signed retry. Verify
   exactly one upstream ping, no host mismatch/forwarding failures, terminate
   child and proxy/listener, check both local ports no longer listen. A tunnel
   startup or liveness failure is a held infrastructure result, not a
   provider diagnosis. No secret rotation or user action.

Even a successful synthetic tunnel is not merchant signed-webhook checkout
qualification. It does not establish legacy provider callback reachability,
inventory restoration or payment settlement. A future separately approved
actual Test Mode session should first perform this credential-free preflight,
then separately prove the exact intended merchant ingress while paused;
never retry an ambiguous checkout. No changes to Ghana/Polar flags or plans.
