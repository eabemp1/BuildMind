# Ghana Mobile Money one-time Builder access (draft; not authorized for live)

Depends on PR #247, not production. No live provider requests, new keys, deployment,
migration application or charges were performed while developing this candidate.

## Product and exact price
- One GHS payment buys one UTC calendar month of Builder from the provider's
  exact successful paid timestamp. PostgreSQL clamps a month-end to the next
  month's last day (Jan 31 → Feb 28/29). The end is exclusive; expired access
  falls to existing Free/trial rules. No automatic renewal, grace period,
  recurring plan, authorization reuse, subscription code or auto-debit. The user
  starts a fresh payment manually only after expiry or full verified reversal.
- Merchant-owned existing standard/founding GHS monthly catalog is read via
  server-configured plan code/amount and verified using Paystack's authenticated
  plan fetch. This is the **price reference only**, never sent as a subscription
  plan on initialize. No inferred prices, regional discounts from client headers,
  new plans, or USD conversions. Confirm the displayed exact amount and terms
  before redirecting to Paystack hosted checkout.
- Ghana's supported wallets: MTN MoMo, Telecel Cash and AirtelTigo Money, as
  offered by the payment provider. Paystack documentation: 
  https://paystack.com/docs/v2/gh/payments/channels/mobile-money
  https://paystack.com/docs/v2/gh/payments/channels
  https://paystack.com/docs/v2/api/transaction
- No MoMo phone numbers/PIN/OTP collected or stored by BuildMind.

## Security and lifecycle
- Separate bm-momo UUID commitment; offer, owner/email, mode, currency and exact
  integer amount persisted before one initialization via `channels:["mobile_money"]`
  and no plan/authorization/invoice-limit parameters. Uncertain/abandoned
  initialization remains reserved until provider-verified irreversible expiry
  is qualified; no risky automatic timeout release. Support must reconcile.
- No operation can create live access via callback or pending/failed response.
  Only authenticated signed charge.success plus same-reference verified provider
  response and immutable commitment project a month. Callback checks receipt and
  exact canonical row read-only. For missed delivery, replay the originally
  authenticated provider webhook after inspecting its actual status; do not
  manufacture webhook events or manual entitlement grants.
- Mode separation, shared owner/transaction locks and cross-ledger collision
  checks. Test receipts cannot change live row. Current active or uncertain
  recurring card/Polar attempts block MoMo; current active or pending MoMo
  blocks other provider attempts. Switching an expired MoMo canonical row to a
  different provider is intentionally withheld until a separate transition
  policy is qualified; ordinary manual MoMo renewal is allowed.
- Verified processed refunds and merchant-accepted resolved disputes are tied
  to exact transaction and receipt. Partial refunds do not extend/revoke the
  paid month; cumulative full refunds or a full accepted dispute revoke only
  that month; refund-before-success creates a revoked receipt without access,
  and late success cannot resurrect it. An old refund cannot evict a new paid
  month. No automatic refund initiation.
- Independent checkout and processing flags; keep receipt/reversal processing
  enabled after new checkout closes. Shared Paystack emergency processing hold
  still applies. Existing Polar, Paystack card, account state and OpenAI budget
  remain intact. New one-time provider is canonical `paystack_momo`; no
  recurring cancellation or resume UI. No new hosting or AI calls.

## Release gates (not yet met)
- Apply migration only after disposable native qualification and a separately
  reviewed production schema plan. Existing #247 stays separate.
- In the existing separately pinned, disposable Test Mode design from #247, use
  `BUILDMIND_PAYSTACK_MOMO_TEST=1`, `BUILDMIND_PAYSTACK_MOMO_PROCESSING=1`,
  `BUILDMIND_PAYSTACK_MOMO_CHECKOUT=1` after owner approval; never point to
  production or the existing Polar fixture. Use official test details and
  examine actual hosted payment instrument/channel shape, exact plan quote,
  provider signature, shadow receipt, duplicate, callback, pending/failure,
  full refund, both refund orderings and expiry. If Paystack lacks a supported
  Ghana MoMo Test Mode instrument, keep live disabled; do not pay real money
  to compensate. No user financial credentials should enter logs.
- Actual live ingress, merchant product/pricing and MoMo-enabled channel must
  be verified. Only after these and real Test Mode lifecycle are verified:
  `BUILDMIND_PAYSTACK_MOMO_LIFECYCLE_QUALIFIED=1`, separate
  `BUILDMIND_PAYSTACK_MOMO_PROCESSING=1`, and finally
  `BUILDMIND_PAYSTACK_MOMO_CHECKOUT=1` with separate owner approval.
  Existing qualified Paystack production processing and emergency gates from
  #247 must also be valid; recurring card checkout flag is independent.
- A separate operator workflow must reconcile stranded unsuccessful checkout
  references using provider-confirmed terminal evidence; automatic abandonment
  release remains off. Genuine live paid-user growth metrics should count
  net-positive verified MoMo receipts, never browser callback/test fixtures,
  before calling this a revenue conversion.
