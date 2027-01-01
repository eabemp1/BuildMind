# Founder project integrity release
The roadmap, monthly review and 90-day goal now use authenticated project ownership, atomic database writes and confirmed UI state. Generated or user-reported activity remains distinct from actual evidence. Existing progress and task records are never replaced by roadmap fill.

## Qualification
- Standard CI: lint, full tests and production build.
- Native scratch PostgreSQL: `PG_BIN=/path/to/postgres/bin bash scripts/qa/roadmap-native-concurrency.sh`. The script uses a new loopback-only cluster and a disposable synthetic password, never a live DB URL.
- Portable container smoke at 0.3 CPU / 512 MiB.
- The API and UI suites cover rejected foreign projects, stale revisions, project switching, rollback and truthful no-op results.

## Release order
1. Confirm exact approved application revision and current production baseline; retain rollback image and keep payment and integration flags unchanged.
2. With owner approval, run `scripts/qa/roadmap-release-preflight.sql` on staging, then production. It is read-only and reports only required column names and aggregate integrity conflicts. Missing legacy goal table, incompatible schema, duplicate review month rows or ownership conflicts require review; don't silently alter founder data.
3. Apply the three new migrations to a disposable staging schema in order, including the pre-existing project-goals migration if absent. Exercise real signed-in owner, second owner and anonymous requests and a project switch; verify project and task counts and existing completed evidence remain unchanged. Do not use real customer data for the fixture.
4. Coordinate application and migration rollout. The new routes fail closed if the required RPCs are unavailable; avoid exposing a new schema feature to a legacy application. Deploy and verify the exact approved candidate, then synchronize main only after production verification.
