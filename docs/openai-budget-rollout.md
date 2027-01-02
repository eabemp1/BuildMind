# OpenAI priority with a monthly budget (rollout gate)

The code does not enable paid inference by default. The operator must apply and
qualify the reservation ledger on an isolated database before applying the
migration to the live Supabase database, then set an approved limit in integer
US cents (maximum 20,000 cents / $200) and explicitly enable `OPENAI_FIRST=on`.

OpenAI is a paid-user benefit only: the server verifies a Supabase user session and an active Builder row with a real provider reference and current paid-period bounds. Trial access, metadata, admin overrides, expired/grace/legacy rows without payment evidence, unauthenticated users, and lookup failures never spend the paid budget. Background jobs without a verified user session use free providers. No paid OpenAI call may use a rented/shared third-party credential; use a properly authorized project credential, not a personal key transferred from another account.

The existing free Groq and OpenRouter provider chains are unchanged. Every
Chat Completions request (including strict review and on-demand provider ping)
must reserve a conservative estimated maximum from a single shared calendar-month
ledger before contacting OpenAI. Missing/invalid limit, unpriced model,
oversized payload, pending timeout, database failure, denied reservation or
exhausted balance causes fallback; the strict review keeps its existing truthful
partial-result behavior. Reservations are monotonic, not refunded (even if the
request times out), and can therefore under-use the authorized monthly budget.
No user prompts, model outputs, or API keys are stored in the ledger.

This is an application admission budget, not a guarantee of the provider's
actual bill: other use of the same key/project, processing price changes, taxes,
currency conversion, previous charges and the provider's billing rules are not
controlled by it. Review published pricing and verify the model before enabling.
Keep a dedicated OpenAI project and separate project-level billing alerts.
The rate table intentionally reserves above published Standard rates and rejects
very large model payloads. Monitor reservation and provider invoice usage.

OpenAI search and embeddings have separate pricing and are not admitted under
this text budget. They require independent opt-in (which must remain off in
production); free research providers and non-embedding tag heuristics remain.
The voice pilot remains off by default. A separately approved single-owner pilot can explicitly reuse the primary credential with `VOICE_REFLECTION_USE_PRIMARY_KEY=1`, only when its dedicated key is absent, `OPENAI_FIRST=on`, and the monthly cap is valid. Its existing daily quota and replay check run first; each clip then reserves 9,000 micro-USD from this same shared ledger before contacting gpt-transcribe. No general paid-user entitlement changes. Keep it off until isolated qualification and owner approval.

Production rollout order:
1. Verify native CI and application CI for the exact merged code.
2. Keep `OPENAI_FIRST=off` and separate paid feature flags off. Confirm no paid
   request in staging. Apply the approved ledger migration; verify permissions
   and exact schema.
3. Set `OPENAI_MONTHLY_BUDGET_CENTS` to the owner's approved currency-converted
   upper limit, `OPENAI_MODEL` and `OPENAI_REASONING_MODEL` to verified models.
   Leave separately priced paths off. Check actual month-to-date provider usage
   and reserve only the remaining approved spending capacity.
4. Set `OPENAI_FIRST=on`, verify a deliberately authorized minimal request and
   its reservation, then verify free fallback for budget exhaustion in isolated
   staging. Keep `OPENAI_FIRST=off` as rollback; never disable the guard to
   recover from a fault. No provider calls or live schema changes from this PR.

Price references: https://developers.openai.com/api/docs/pricing
