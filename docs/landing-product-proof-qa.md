# Landing product proof qualification

Motivation: one early-stage founder reported that the product's purpose was unclear. That feedback does not identify a particular failure inside the product. This landing-only change makes who it is for, the next-action output, prepared work, evidence and the free sample entry point explicit.

## Product image provenance

- Source: exact compiled main `9b37384df7f01f009da2fecc22ee7a5f8703cc45`, captured on January 1, 2027, through the actual `/today` route with a signed, synthetic user/project.
- Viewport: mobile 390×720, dark theme, saved example action: “Interview three independent café owners”; reason: “Confirm real behavior”; primary action: start a 15-minute focus block. Previously-dismissed install/tour state was synthetic. The image is the actual rendered app, not a composited representation.
- A loopback-only mock Auth/JWKS/PostgREST and controlled browser read responses supplied fictional data. The capture recorded 16 synthetic Auth reads and two project reads, zero DB write attempts and two blocked AI requests. No production records, real identities, provider calls or paid services. Browser CSP was bypassed for the local mock Supabase alternate port only; the anonymous landing qualification uses actual CSP.
- The image was encoded to lossless WebP without changing any pixels (390×720, 17,946 bytes, SHA-256 `ad1d34d3038ecd727189d8f1b2c6570a7c255d32a575f87541854c1d2fb5a2b3`). It is marked as actual app/sample project and synthetic data. The static image needs no server-side image optimization or inference.

## Verification boundaries

- `/try`, preview data, auth, Today, Work, shared layouts/global styles, payments, MCP and database are untouched.
- The landing no longer uses ambiguous public aggregate account/project counts as social proof or fetches them on the first visit. Stats endpoint and owner dashboard are unchanged. Existing landing/CTA/demo attribution stays in place; QA browsers are excluded. No additional AI requests.
- Existing optional free stress-test remains explicitly user-triggered. Its illustrated sequence and generic fallback are labelled as examples; an unavailable personalized result is not silently presented as genuine. The idea input and result are excluded from autocapture and mask-marked. The test types synthetic text but never submits it.
- Native video modal retains the original local video, includes a direct download and free signup link, and supports keyboard focus and Escape. The primary demo and signup are ordinary links, available before hydration.
- `scripts/qualify-landing-browser.mjs` runs only on a loopback/private isolated origin. The dedicated CI workflow builds the exact portable app with fake credentials, internal-only network, 0.3 CPU and 512 MiB, and checks 1440, 390, 320px including dark/light, deliberately late optional fonts and a no-JavaScript document. It attempts the actual sample/signup navigation, verifies CTA contrast, checks the existing video download, keyboard dismissal/focus restoration, input exclusion and absence of provider or analytics writes. Browser requests to providers/analytics are blocked.
- Public landing first-use qualification does not claim real customer acquisition, payment conversion, actual provider latency or autonomous Work missions.

No deployment or production changes.
