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
  is qualified; no risky automatic timeout release. Support must reconcile. A strictly validated hosted URL is bound once to the exact owner/reference before disclosure. Reopening an existing bound checkout resumes only that session and exact price, never initializes a second payment. If its result is ambiguous/unbound, show the owner their support reference and keep the hold. Hosted URLs are omitted from data export.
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
  full refund, both refund orderings and expiry. The official Ghana Test Mode guide documents an MTN MoMo test number without PIN/OTP: https://paystack.com/docs/v2/gh/developer-tools/integration/test-payments. Use only Test Mode; do not pay real money to compensate for a fixture failure. No user financial credentials should enter logs.
- Actual live ingress, merchant product/pricing and MoMo-enabled channel must
  be verified. Only after these and real Test Mode lifecycle are verified:
  `BUILDMIND_PAYSTACK_MOMO_LIFECYCLE_QUALIFIED=1`, separate
  `BUILDMIND_PAYSTACK_MOMO_PROCESSING=1`, and finally
  `BUILDMIND_PAYSTACK_MOMO_CHECKOUT=1` with separate owner approval.
  Existing qualified Paystack production processing and emergency gates from
  #247 must also be valid; recurring card checkout flag is independent.
- Before live enablement, qualify an abandoned/failed checkout with a provider-confirmed, irreversible terminal outcome and operator recovery path. Paystack's transaction status and hosted checkout docs do not establish that an abandoned/failed reference cannot later be resumed or settle asynchronously. The merchant-level session timeout is configurable (and can be zero); timeout elapsed alone is not proof of the exact reference's irreversible final outcome. Do not infer cancellation from UI closure, timer, failed attempt, 404, or pending state. See https://paystack.com/docs/v2/payments/concepts/transaction-statuses and https://paystack.com/docs/v2/api/integration and https://docs-v2.paystack.com/api/errors/transaction/. Until an exact isolated provider evidence contract is proven, never automatically release an unpaid reference; users may resume the same bound session or contact support. A verified full refund already proves terminal paid reversal and can permit a new MoMo month.
- The private revenue tab reports a separate, distinct count of eligible live MoMo payers this week (Ghana Monday UTC), including renewals and excluding QA/test/revoked receipts; any incomplete source stays unknown. It is not MRR, and not a cross-provider first-time payer metric. Total first-live payer/conversion remains unknown until complete historic, matched cross-provider ledger evidence exists. Account export contains own commitments (without hosted URL), receipts and adjustments; no payment authentication details are stored.
