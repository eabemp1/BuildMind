# PostHog snapshot pilot

PostHog is an optional manual import in **Settings → Integrations**, not a background sync. BuildMind sends one fixed read-only aggregate query to the selected PostHog US or EU Cloud project, with a seven-complete-day UTC window. The query reports tracked pageview events and distinct tracking IDs attached to pageviews across that PostHog project. Counts may include preview and other hosts; the import does not filter by domain. These are not unique people, conversions, revenue or attribution; instrumentation and late event arrivals affect the numbers. No event rows, properties, profiles, page URLs or credentials are saved. Empty/malformed/error responses never overwrite a prior snapshot.

## Staging rollout only

1. Apply the local snapshot-table migration to a verified isolated Supabase staging project. The new table has RLS and explicit service-role-only grants.
2. Set `POSTHOG_SNAPSHOT_ENABLED=1` only on the intended staging deployment. The default is off. Do not share or reuse a production access token.
3. When authorized to perform a live provider test, create a dedicated [personal API key](https://posthog.com/docs/api) limited to the selected project and [Query: Read](https://posthog.com/docs/api/scopes). BuildMind uses it for one import and does not infer that the key has no other permissions.
4. Select a BuildMind project, enter the PostHog Cloud region and numeric project ID, and import. Read back the snapshot, switch to another BuildMind project, verify the snapshot did not follow, and remove it from the original project. Revoke the test key in PostHog when finished. Use provider fixtures instead if no live call is authorized. The existing rate-limit RPC must be available: the import checks it before every provider attempt, including attempts that the provider later rejects. Turning the feature flag off stops imports and advice but leaves removal available for existing owners.

A new Today recommendation can use a recent snapshot as optional traffic or tracking context. Its model input contains only aggregate pageviews and coverage dates, not the project ID or any user identifiers. A stale or missing snapshot, unconfirmed project ownership, or Test Mode omits it. Importing never changes the founder’s existing task or triggers a fresh recommendation. No recurring fetch, trial or paid plan is created by this code. The live request may consume the account's API read budget, so no live testing is part of offline verification.

Provider reference: [PostHog SQL query API](https://posthog.com/docs/sql).
