# Voice Reflection pilot

This change depends on PR #152's scoped written Reflection flow and durable Today check-in receipt. It is disabled by default. Do not enable it in production as part of deploying this patch.

## Founder workflow and privacy

Voice is optional and typing remains available. The capture control appears only for an explicitly allowlisted founder with a qualifying, owned, exact project/day check-in, and only when the voice provider key is configured. Record only your own debrief, up to 30 seconds. Playback is local. Leaving the tab while requesting mic permission or recording cancels capture; a late stream is stopped immediately. Discard and project/scope changes release local audio.

Choosing **Prepare editable transcript** is the separate consent to upload the recording to OpenAI; BuildMind doesn't store the recording or the raw transcript. This does not promise anything about OpenAI's retention. The founder edits text and picks what to carry into empty typed fields, then separately saves the normal typed reflection. It doesn't send messages, change outcomes, add scoring, or infer purchase intent from a transcript.

The client decodes recordings selected by the browser and normalizes to 16 kHz mono PCM WAV. The API independently caps body bytes, validates the WAV and duration, and rejects missing/invalid/cross-project scope before reserving a call. The pilot reserves at most 3 requests per founder and 10 globally, per UTC day, in PostgreSQL before contacting the provider. Reservation is conservative: a duplicate operation ID is refused and an accepted reservation isn't returned if the provider fails. Audio and transcript content are not written to the quota table; only founder ID, attempt ID, UTC day and milliseconds are retained there.

## Explicit primary-key recovery mode

For an individually approved owner-only pilot, `VOICE_REFLECTION_USE_PRIMARY_KEY=1` reuses `OPENAI_API_KEY` without copying it into another secret. The mode requires exactly one valid allowlisted UUID, `OPENAI_FIRST=on`, a valid positive `OPENAI_MONTHLY_BUDGET_CENTS`, and an absent dedicated voice key. It preserves explicit recording consent, check-in ownership, 30-second/three-daily user limits, and replay fencing. Before contacting OpenAI it additionally reserves a conservative 9,000 micro-USD per clip from the existing atomic monthly ledger (twice the current full-minute rate of gpt-transcribe). Budget denial, missing configuration or database failure fail closed. No text entitlement changes or model calls from setup. No public or automatic activation.

## Isolated staging verification before any rollout

1. Verify #152's exact scoped written flow in isolated staging. Apply the additive voice quota migration to isolated staging only after separate approval.
2. Verify the preview uses the isolated database. Leave production and all other environments disabled. Use disposable account UUIDs and the preview's branch-specific `VOICE_REFLECTION_PILOT=1`, `VOICE_REFLECTION_PILOT_USERS` and `VOICE_REFLECTION_OPENAI_KEY` only if approved. Keep the key server-only. Do not use a founder's actual voice note for validation.
3. Verify signed-in allowed, signed-out, no paid call from denial, project switch, quota denial, explicit transcript acceptance, and normal typed saving separately. Validate microphone decisions, native recording formats and UX on physical Android Chrome and iPhone Safari. Do not infer real mobile support from a narrow desktop viewport.
4. Treat enablement as a separate release decision. Remove temporary previews, access and fixtures after testing.

## Offline reproduction

Run focused Vitest suites as usual. To also run the optional route-to-quota integration without a hosted database, install a pinned `@electric-sql/pglite@0.3.15` in an isolated scratch directory, then run:

```sh
VOICE_TEST_PGLITE_PATH=/absolute/scratch/node_modules/@electric-sql/pglite \
  npx vitest run __tests__/api/voiceReflectionQuota.pg.test.ts
```

This runs the real route, Supabase client serialization, actual SQL migration and service role grants in disposable PGlite, and real provider adapter request construction. Authentication and HTTP transport are fixtures; no real provider call, recording, network, hosted Supabase or multi-session database is exercised. Also run `PGLITE_PATH=/same/path node scripts/smoke-voice-pilot-quota.cjs` for the database-only grants, bounds, replay and cleanup checks.

For native parallel qualification, use the standalone `scripts/smoke-voice-quota-concurrent.cjs` with absolute `VOICE_TEST_PG_HOME` (local PostgreSQL `bin` + `lib`) and `VOICE_TEST_PG_CLIENT_PATH` (local Node `pg` package). It never accepts a database URL: it starts and stops its own password-protected loopback cluster. Twenty independent connections check global, owner, and replay admission concurrently. This is not a hosted Supabase test.

Browser acceptance can be reproduced using a synthetic mic and a mocked response. Verify zero uploads before the explicit button press, a single valid WAV upload afterward, transcript edits changing only empty typed fields, hidden/project-change cancellation, denied-mic typed fallback, and no automatic save. A local Chromium result is not physical-device qualification.
