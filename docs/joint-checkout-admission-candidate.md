# Joint checkout admission candidate, 31 Dec 2026 — draft / do not deploy

Sandbox commit 4c68853 passes five workflows and Render deploy dep-dcr7u1jl550s73edqh7g is pinned to that commit. This subsequent **SQL-only** candidate does not change that deployment or enable live checkout.

## Production read-only audit
- The production subscription provider CHECK currently permits Paystack and Stripe only; the canonical table is owned by postgres and has a unique index on user_id. The founding eligibility column is present. The Polar receipt table and the three primary Paystack ledgers are absent. The trial_started_at and trial_expired columns were also absent in the inspected production catalog.
- Aggregate rows: two provider-unlinked Builder/active rows (one with future period), three provider-unlinked free/free rows. Do not backfill paid receipts or delete/overwrite these rows; they are not evidence of receipt-backed entitlement. Existing user-level state is not changed.
- Legacy provider checkout objects and disabled endpoints still need inventory. The staged source/SQL rollout order must be separately reviewed; original marker-writing versions are incompatible with the protected trigger. No constraint widening before the compatible held source is in service and rollback paths verified inert.

## SQL admission primitive
The new additive SQL creates the Polar commitment store and reserves exactly one fixed USD 39 checkout attempt per owner and isolated mode; both Polar and Paystack reservations acquire the existing Paystack owner lock, and Polar additionally takes its existing owner lock. Pending Paystack commitments, existing bindings, canonical non-free or ambiguous state, and other/new Polar attempts fail closed. No reservation is automatically released. A separate exact-owner, exact-mode, exact-product binding of a provider-generated checkout ID is one-way and idempotent. Store is RLS-protected with no direct client/service-role grants. Both native lock directions and ownership checks must pass a disposable CI DB. No hosted DB is used by this workflow.

**Remaining integration / release blockers:** 
1. Wire a verified official Polar checkout response to the reserve/bind RPCs before emitting a checkout URL; require exact price, product, mode, checkout reference, owner and signed initial receipt correlation. No call if reservations are unavailable or existing attempts exist. Don't use a client-supplied attempt/reference.
2. Qualify safe recovery for abandoned/ambiguous provider sessions (provider-confirmed irrevocable expiry/cancel with no paid order); retain hold until evidence exists. No timeout-based unlock. No repeat or provider switch after an already-active entitlement.
3. Finish actual isolated Sandbox cancellation/resume, renewal, immediate revocation and refund/dispute/held-delivery evidence, including exact schema+route version. Reconcile actual provider receipts rather than inventing users or charges.
4. Qualify the exact Hostless ingress (no spoofed Vercel headers), fixed live catalog price, product and signing key, canonical production DB; exclude unverified regional/founding discounts and keep Paystack off unless independently qualified.
5. Owner review of source/schema rollout, constraints/roles, legacy session/endpoint inventory, hosted staging evidence and safe rollback. Only then enable live webhook first, verify receipt wiring, and finally enable hosted checkout. No actual real-money test charge is authorized.

This candidate is deliberately not a live feature: it changes no app route, credential, subscription, charge or deployment, and does not yet bind a first signed paid order to a commitment. Existing canonical projector tests remain unchanged.
