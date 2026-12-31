# Readability & UI discipline (December 29, 2026)

This is a small refinement of BuildMind's existing dark/light, graphite/gold identity, not a redesign. Existing page structures, AI/decision logic, data interfaces and navigation are retained. No visual reference assets were used.

| Surface | Refinement | Separately held |
| --- | --- | --- |
| Shared | Standard surfaces keep the original palette and type hierarchy, with readable neutral text, 14px default body, rem-based scale, contrast-safe gold action foreground, selective 44px targets and existing focus rings. | Full contrast audit of all semantic/status/legacy inline colors and screen-reader review. |
| Today | Larger readable rationale, labels, evidence text, wrapping; disclosure announces expanded state; complete alternative text and duration visible. | Recommendation/cache/receipt identity and service-state provenance remain in #208 and staging. |
| Work | Library distinguishes loading, refresh, failure, true empty, setup/partial availability; retain previously loaded rows on same mounted surface, discard older request responses; title/type/date/project/status legible; existing preparation behavior disclosed. | Read-only reopening vs generation semantics for old prepared plans, usage/cost disclosure, signed-in state and scope verification. |
| Progress | Wrap tabs, selected state announced, stale/error count cannot be represented as zero; retry. | Chart units, denominators and decision narrative need a separate data-backed review. |
| Projects | Existing project count and current-plan capacity distinguished; explicit disabled-New reason. | Detail layout and risk denominator qualification. |
| Coach | Project title wraps, tone controls visible, quick actions are accessible via More actions, prompt bar keeps its layout; generic pending status replaces simulated reasoning. | Full history/retry and context provenance across both Coach surfaces. |
| Find Customers | Shared readability/focus/CTA improvements apply. | No direct page edits, avoiding overlap with #209. Search/result-input freshness, review-before-publish and deeper flow remain separate. |
| Experiments | Readable controls; failed list/refresh is not empty; retry, cached last loaded data retained. | Evidence replay and scoped lineage remain #207; creation/management restructuring held. |
| Break My Startup | Saved titles wrap rather than hiding identifying text, accessible delete action, explicit confirmation and no removal before server acknowledgement. | No promise of undo; publishing/scan limits and provenance require separate review. |
| Achievements | Visible Earned/Locked labels alongside existing medals and rarity; readable criteria. | No invented linkage between badges and business progress. |
| Settings | Labelled switches with On/Off; notifications stay non-editable until successful server read; serialize and display saved/not confirmed; retry if state unknown. | Full signed-in hydration/profile privacy/reset review. |

## Qualification

Unit tests cover neutral contrast across all five standard theme surfaces, Work first load / refresh race / retry, Coach quick-action expansion / truthful pending state, and the existing application regression suite. Real Chromium component fixtures (Today decision/evidence + Work library, fictional content) compared current `main` to the candidate in dark/light at 320, 768, and 1440px, and simulated 200% root-font zoom. No horizontal overflow was observed on these fixtures, keyboard focus remained visible and minimum sampled controls increased from 32 to 44px. These are real rendered components, not authenticated full pages, and not a comprehensive accessibility/performance audit. The existing native browser fixture is held until authenticated staging exists.
