# Billing checkout presentation (source-only draft)

The server checkout contract already independently holds Ghana Paystack by
default and whenever portable Polar live or Sandbox mode is requested. The
Upgrade page previously rendered Ghana selection regardless of these gates.
This change adds a private no-store authenticated **GET** that reads only
existing configuration/admission helpers; authentication verifies the session.
No provider request, receipt/checkout/usage reservation, trial bootstrap,
subscription query or mutation is performed. No flags, payment routing,
country pricing, amount or existing server checkout validation are changed.

The response exposes only closed states: check, test, paused or unavailable
(Polar has no paused value). "Check" means the configuration admits asking the
existing checkout endpoint for an authoritative quote; it does not promise
that account-specific subscription, catalog, commitment, provider or price
checks will pass. Paystack holds and incomplete configuration are reflected.
An existing non-GH proxy country header cannot imply a GH checkout is eligible;
the actual checkout endpoint still enforces the same country/price rules.
For the GET, use the existing Polar pinned ingress checks without requiring a
POST-only Origin; a supplied Origin must match. The actual POST independently
rechecks authorization, browser Origin, verified buyer, exact price, provider
response and durable commitment. No new payment is started when availability
is unknown/unavailable. A retry only repeats the read-only GET. Existing
provider returns and already committed quotes keep their verification/handoff,
independently of availability. Test options are explicitly not live entitlement.

The free/Trial founder Settings Billing upgrade link now uses the existing
on-accent foreground instead of white, scoped to that link. No shared theme
or layout changes. The /pricing anonymous redirect is a separate marketing
routing question, not changed here; confirm intended access with the first-use
work before considering middleware changes.

Qualification uses mock policy tests for exact server flag combinations,
mock route-entry tests to prove zero writes and credential leaks, and a
compiled synthetic signed browser fixture (actual default hold and mocked
additional GET states) at 0.3 CPU/512 MiB, no provider/network, light mobile
and dark desktop. No current live environment flag values are inferred from
the public page, no production/staging/provider credentials were accessed,
and no real checkout or activation was attempted.

Older held Ghana billing drafts #247/#249/#250/#256 touch upgrade and/or
Settings, so future reconciliation must re-test the combined UI and server
contract. This draft neither edits those branches nor resumes payments.
