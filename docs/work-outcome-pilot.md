# Account-only Work → Today pilot

Default off. Only enable on an isolated preview first. Keep providers disabled.
- `WORK_OUTCOME_LINEAGE=1` enables the server gate, not global access.
- `WORK_OUTCOME_PILOT_USERS` is a server-only comma-separated list of specific Supabase account UUIDs, for this environment only. Missing, empty or malformed lists deny everyone.
- `WORK_OUTCOME_TODAY_CONTEXT=1` also permits the shared Today context to use confirmed outcomes for allowed accounts only.
- Do not set or rely on `NEXT_PUBLIC_WORK_OUTCOME_LINEAGE`. The Work page derives a boolean per authenticated request.
- Existing active-project and Test Mode restrictions still apply; only confirmed outcome category and UTC day enter the Today context. Never publish the list or reuse a production account UUID for staging.
- Verify both allowed and ordinary signed-in staging accounts; verify controls, GET and POST admission, project isolation, confirm/reopen/correct/withdraw, and a single injection in both Today paths. Keep production flags untouched until explicitly authorized.
