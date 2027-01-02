# Held Ghana one-time simulated MoMo session preparation

Source base is fully qualified #295 6ad57a5460bfc9d58ba75d0757ceac8866d12ec4.
This branch only prepares offline guards and a **non-executable** workflow template
under docs/qa (not .github/workflows). Existing actual workflow, expired key
pair and affected production refs remain untouched. No key, private PEM,
merchant secret, live URL, actual checkout or external merchant operations.
No protected GitHub environment is created or changed here.

Before activation, separately confirm authorized Test Mode account, exact
catalog code/amount/currency/monthly interval (GHS 200 minor units), supported
simulated MoMo and exact complete prior Test webhook inventory. If account
session or key not available, stop rather than guessing or using real identity.
No new key creation/rotation without explicit approval, never send credentials
over chat. If necessary, user manually enters their existing authorized test
key into a dedicated ephemeral GitHub environment restricted to the exact
new branch and one reviewed job. Do not reveal/retrieve its value after saving.
Verify no secrets are bound in production, Polar, general repository variables
or other environment. Old test key was deleted; do not reuse or request blindly.

After separate approval and the current catalog/inventory confirmed:
1. Generate RSA-3072 one-use keypair in private ephemeral local scope, private
   PEM mode 0600, never uploaded, stored in GitHub or sent in chat. Public SPKI
   PEM only on isolated actual branch; SHA256 in exact separately approved
   protected environment. Egress only the exact approved catalog code, GHS 200
   MoMo, synthetic owner metadata, exact HTTPS callback, one initialize, and
   verify only returned matched reference; no other merchant traffic via app.
   Pre-validate public key hash/format/modulus before merchant setup and before
   checkout; one RSA-OAEP/SHA256 ciphertext only, no public plaintext URL.
2. Prepare actual workflow from the inactive template into a fresh exact
   `test/ghana-paystack-actual-20270102` branch, not any existing shared ref.
   Environment accepts exact expected commit SHA, prior complete canonical
   inventory hash, catalog code, public-key hash and explicit test-only approval.
   Newly created commit must be inspected and exact SHA bound before push.
   First push only, no reruns, fixed GH₵2, synthetic confirmed owner only.
3. Verify chosen instrument is official test data. Run credential-free local
   preflight already proved on #295. Actual session confirms inventory before
   public tunnel, starts paused native app, requires counter-backed unsigned
   ingress denial before temporary endpoint creation, then signed merchant ping
   before test-only checkout admission. One initialization and encrypted URL
   handoff only; do not retry ambiguous or timed-out attempt. No real money,
   recurring payment or canonical live entitlement. An unexplained 409 is held.
4. Verify signed exact-reference receipt and read-only callback verification;
   canonical owner remains free. Freeze proxy and stop app before merchant
   temporary endpoint cleanup; compare exact entire prior inventory after
   cleanup, never delete an ambiguous endpoint. Destroy native DB/owner,
   proxy/tunnel and artifacts, remove ephemeral environment secret + approval
   variables and private encryption key; verify cleanup. If cleanup not
   confirmed, stop and report rather than retry. No production flags/migration,
   subscriber entitlements, Polar or Work changes.

This is readiness only; actual execution and all credential/merchant actions
are separately held. The user must not be asked to repeat code/password in chat.
