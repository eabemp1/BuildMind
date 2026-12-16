# Opportunity Radar comparison: eligibility cut

These are synthetic behavioral checks, not discovery accuracy measured on live listings.

| Behavioral assertion using identical input | Previous code | Candidate |
| --- | --- | --- |
| Online US-residents-only program does not outrank usable option for a Ghana-based founder | Fail | Pass |
| Earlier-today deadline is not treated as actionable | Fail | Pass |
| Unknown funding and incorporation requirements do not become actionable | Fail | Pass |
| A location does not establish citizenship | Fail | Pass |
| Explicitly closed page with later date is excluded from recommendation | Fail | Pass |
| Explicit geographic mismatch stays out of the recommended position across all five stages and country fixtures | Fail | Pass |
| Extracted conditions and cost retain publisher wording rather than conflicting model fields | Fail | Pass |
| Project-specific Radar list only shows that project; global inbox still works | Fail | Pass |
| Unconfirmed discovery stays out of Today and suggests checking instead of submitting | Fail | Pass |

The nine checks were run against the old paths before editing; each failed the expected assertion. With the candidate, the nine passed alongside 40 existing Radar, budget, automatic-discovery and route tests. The stage fixture checks place eligibility, not usefulness to five industries. No live search/read/model requests were needed. Per-run provider budgets and subscription boundaries are unchanged.

TIMFA workflow reviewed: independent sources, authoritative application links, eligibility, deadlines and costs. Keep those checks; do not carry over a minimum results quota. Still unmeasured: real source coverage and freshness, source identity/apply-link validation, deduplication across publishers/cycles, milestone/industry ranking, effort/budget personalization, learning and retention. Keep this draft out of production pending the release gates.

## Immediate continuation
The selected-project view now sends its project ID, drops late responses from the previous view, and leaves a deliberate all-tracked-items view. Manual adds and automated discovery use the same owned project identity for ranking and writes; legacy unassigned rows are not silently reassigned. URL identity retains cycle query parameters and separates publisher authority from availability. Candidate selection rotates across search categories within the existing read budget, rather than spending it on the first result group.

The catalog publisher list and cross-source edition comparator have offline coverage. They are not wired to a verified label or a durable refresh cache yet. A publisher rule would have to use the observed final URL and verified opportunity-specific evidence; its presence doesn't establish eligibility or an open application.
