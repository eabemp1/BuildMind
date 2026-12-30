# Admin growth metrics evidence contract

The Growth tab is not an authoritative customer ledger. This deliberately conservative correction keeps the existing response keys so existing integrations need not infer a new schema. Unsupported activation/payment/action-identity fields now return null; the admin UI renders them as unavailable, not zero. Numeric diagnostics have no verified-target status.

## What is reported

- New auth accounts created between Ghana local midnight and the report time (all account types; not genuine users).
- Canonical Builder subscription plan records by distinct auth-account ID. These rows include canceled/other statuses; they are neither confirmed effective entitlement nor proof of a successful transaction. Editable profile/metadata flags and webhook claim rows are not used.
- Recorded activity proxies: unique existing auth accounts with a project creation, context last-active date, reflection, explicitly recorded completed/partial/overridden learning outcome, or update to completed roadmap task. Automatic context updates and merely generated AI actions are excluded. These historical signals do not prove human usage.
- D30–37 recorded-activity proxy on fully aged 37–60-day cohorts. Roadmap completion and completed/partial learning outcome counts describe separate source rows. Never sum rows across the sources; a single real action may have several records or a repeated receipt.

## What must remain unknown

- Actual daily unique genuine users, cross-source unique completed actions, activation, activated-to-paid conversion and first verified live payers this Ghana calendar week. Neither an account nor a subscription marker proves the required outcome. Legacy cross-source records lack a universally reliable action identity; partial and learned are not full completion.
- Daily goal: 2 genuine new users. Weekly goal: 2 distinct first-ever verified live payers. Before claiming either, require approved exclusion rules for owner/test/non-human accounts and authoritative, historically complete live payment transactions (successful positive charges, verified account linkage and first paid time after deduplication by provider transaction identifier). No payment ingestion or new storage is introduced.

## Read integrity

Reads use exact counts, ordered stable row IDs, bounded ranged pages, duplicate/changed-count checks, and an explicit terminal page for Auth pagination if no usable total is returned. A failed or incomplete read returns HTTP 503 and clears the previous dashboard snapshot rather than claiming zero. This is a bounded best-effort observational scan, not a cross-table transactional snapshot. At >10,000 rows per source, an unavailable result is preferable to a silently truncated total; a future server-aggregate solution should replace the scan at scale.

Admin authorization is unchanged. No production reads, data changes, schema changes, provider ingestion or deployments were performed in the qualification of this branch.
