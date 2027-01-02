# Ghana isolated quick-tunnel/session diagnostics — offline only

Based on exact actual QA source 52238ba5df5187f72dbfe444cb32010be4385b92. This is a detached QA-only candidate; no actual branch or workflow ref changed. No BuildMind product/billing/provider guards changed.

## Diagnosis

[Actual run 53141822043](https://github.com/eabemp1/BuildMind/actions/runs/53141822043) reached native schema/REST/Auth ready, then held. Non-null zero aggregate proxy counters prove proxy construction returned. The exact orchestrator calls makeTunnel and then proxy.setOrigin(tunnel.origin) **before** fixture.startPaused, whose first action is the build log. No build log narrows the failure to tunnel startup/origin discovery or origin binding. No checkout was attempted and no merchant endpoint proof exists. Prior run 53120244152 reached checkout 409, a different failure. Actual exception was swallowed; do not claim a confirmed root cause.

Concrete offline defect: the old stdout/stderr scan shared a partial-line buffer. Interleaved stdout while a hostname is split across stderr can destroy a valid URL. The regression reproduces exact old scan loss; the corrected parser tracks independent bounded streams and does not synthesize a hostname across streams, while retaining exact-origin rejection and no raw logs. It recognizes a final complete unterminated line only at that specific stream's end. This is a plausible failure mechanism, **not evidence it caused the actual held run**. Binary hash, origin format, approval and proxy signature/egress fences are unchanged.

Session diagnostic contains only fixed phase/reason labels, static completed milestones and cleanup failure names. Distinguishes fixture, merchant setup/inventory, proxy startup, tunnel config/read/hash/spawn/exit/origin timeout/log parsing, origin binding, paused build/runtime, held merchant proof, driver/seal failure, merchant restoration and local cleanup. No error text, URL, endpoint label, secret, payment reference, email or provider response is copied into the new record. Existing finer checkout/receipt phase is preserved by actual runner when already set; no success inferred.

## Verification (2027-01-01)

Copied exact base files plus candidate changes into a fresh isolated temporary directory, verified all 34 executable/test/migration Git blob SHAs against the exact candidate and base, and ran with an empty environment except PATH/HOME, Node 24.24.0, no provider credentials. All prior guard tests, new diagnostics/parser tests, root's checkout hold classifier and egress tests, local schema check and real loopback-lifecycle tests passed:

- node --check scripts/qa/ghana-provider-actual.mjs
- node --test scripts/qa/ghana-provider-{preflight,adapter,session,session-diagnostic,fixture-binding,legacy,loopback}.test.mjs scripts/qa/ghana-local-schema.test.mjs scripts/qa/ghana-runtime-lifecycle.test.mjs scripts/qa/checkout-hold-classification.test.cjs scripts/qa/ghana-provider-egress.test.cjs
- node scripts/qa/ghana-local-schema.mjs --check
- **71/71 pass, 0 failed, 0 skipped**. Curated SQL SHA256 f21e1962f9b605b60a508fd1f23469473ef42f4809e81f632264f7ffb49cebd1; eight billing migrations unchanged. No merchant call, actual tunnel process, live host, checkout, database apply or payment.

## Recommendation

No further actual attempt or credential rotation for this evidence. If a future separately authorized session is needed, first qualify the pinned temporary HTTPS ingress independently of merchant credentials and retain the exact startup phase/closed cause. Only after protected ingress is genuinely ready should the intended isolated Test Mode flow proceed. If tunnel failure persists, investigate the specific startup reason or existing approved no-cost stable stage; never weaken origin/signature checks, guess merchant results, or retry an ambiguous checkout. If 409 recurs after checkout is attempted, use the separate bounded checkout classifier.
