# Landing product proof qualification

Motivation: one early-stage founder reported that the product's purpose was unclear. That feedback does not identify a particular failure inside the product. This landing-only change makes who it is for, the next-action output, prepared work, evidence and the free sample entry point explicit.

## Native sample provenance and design

The first draft used a real compiled Today capture (synthetic signed project), but its cropped edges and fixed dark contrast looked pasted into the landing hero. The revised panel is native HTML, using the same app theme tokens, type and accent hierarchy as the surrounding page. It is a deliberately read-only example, not a screenshot or a live workspace.

The example task (“Interview three independent café owners”), reason (“Confirm real behavior”), and 15-minute focus duration derive from the actual synthetic Today capture on exact main `9b37384df7f01f009da2fecc22ee7a5f8703cc45`. Its illustrative first move and evidence prompt explain the existing decision → execution → reflection workflow, not a new autonomous capability. The panel is labelled “Illustrative sample”, and the footer explicitly says that it is not a live workspace. It has no imitation controls, invented metrics, personal data, extra dependencies, images, storage, providers or inference. The adjacent existing /try link is the actual interactive path. 

The earlier capture was compiled with a loopback signed mock Auth/JWKS/PostgREST and fictional data. No real identities or production records were accessed. The crop is no longer shipped.

## Verification boundaries

- `/try`, preview data, auth, Today, Work, shared layouts/global styles, payments, MCP and database are untouched.
- The landing no longer uses ambiguous public aggregate account/project counts as social proof or fetches them on the first visit. Stats endpoint and owner dashboard are unchanged. Existing landing/CTA/demo attribution stays in place; QA browsers are excluded. No additional AI requests.
- Existing optional free stress-test remains explicitly user-triggered. Its illustrated sequence and generic fallback are labelled as examples; no prior check-ins, confidence, or real agent steps are asserted. The exact API response status distinguishes deterministic wording-only preview, partial/complete idea analysis and unavailable sample. None claims an adaptive Today/Reflect journey or verified market evidence. Both existing landing idea fields and the illustrative result are excluded from autocapture and mask-marked. The test types synthetic text into both but never submits it. The existing explicit stress-test form still navigates to /break with its entered idea when deliberately submitted; its route behavior is outside this change.
- Native video modal retains the original local video, includes a direct download and free signup link, and supports keyboard focus and Escape. The primary demo and signup are ordinary links, available before hydration.
- `scripts/qualify-landing-browser.mjs` runs only on a loopback/private isolated origin. The dedicated CI workflow builds the exact portable app with fake credentials, internal-only network, 0.3 CPU and 512 MiB, and checks 1440, 390, 320px in both dark/light, deliberately late optional fonts and a no-JavaScript document. It requires the native example task and explanation to fall within the initial mobile viewport and verifies the task/reason contrast and font size and checks the pre-paint navbar palette against the saved theme. It attempts the actual sample/signup navigation, verifies CTA contrast, checks the existing video download, keyboard dismissal/focus restoration, input exclusion and absence of provider or analytics writes. Browser requests to providers/analytics are blocked.
- Public landing first-use qualification does not claim real customer acquisition, payment conversion, actual provider latency or autonomous Work missions.

No deployment or production changes.
