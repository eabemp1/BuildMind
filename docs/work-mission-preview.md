# Work mission UI preview

Independent of the worker, migrations, auth changes and deployment. Default off. In the isolated compiled fixture set WORK_MISSION_UI_PREVIEW=1 on the app container and open Work. The existing owner check must succeed. No mission endpoint, scheduler, new store, secret, external data, model or send is used. Edits survive switching Work tabs. Leaving Work, reloading, changing project or changing synthetic founder clears the preview.

## Boundary with Leap’s #269

The UI models a constrained subset of [the typed contract](https://github.com/eabemp1/BuildMind/blob/d530bc8e9234db9ad9f2589ae1daf6e6e7522ce9/lib/work/missions/contract.ts). An isolated check reads that exact schema in a second sparse checkout and removes it before building. It checks example views, packets, positive and negative action vectors and the pilot tool IDs. There is no runtime dependency on that branch.

| UI | Wire meaning for later integration | Not authorized |
| --- | --- | --- |
| Approve scope | start with explicit projectId, operationId, first_customers request, channel, bounded audience, consent, testOnly and maxSpendMicros 0 | No automatic launch, budget selection or permission to contact |
| Progress | queued, running, needs_input, ready_for_review, reviewed, canceled, expired | No worker progress percentages or inferred success |
| Missing sources | needs_input requires explicit cancellation and another reviewed start | No automatic retry, lookup, or cross-project fallback |
| Review | review with exact projectId, missionId, revision and operationId acknowledges the packet only | Draft edits and approval remain preview-only |
| Cancel | cancel with the same identity and revision fields, only while open | Never claim durable cancellation until confirmed |
| Pause, resume, manual step, activity | Local presentation only | No such commands or step events assumed |
| Report and receipt examples | Synthetic UI annotations only | No writes, provider claim, earned reward or business outcome |

On eventual integration, scope reads to the confirmed owner and exact project. Treat failed, malformed, foreign or missing reads as unavailable. Do not render an empty list on failure. Reconcile 409 with a fresh read. Keep one operation ID for the same intent, including an ambiguous response. Never advance a stale revision, resubmit blindly, or infer approval from copying. Wire only after agreement with Leap on identity, revisions, action names, event/receipt provenance, and pause semantics. Recheck against the agreed schema and test reordered responses, expiry, restart and concurrency with the actual backend separately.

## Walkthrough

1. Review the fictional source boundary, audience and channel. Consent resets on edits. Advance the example through preparation. Pause, resume and inspect activity.
2. Check the source note and example.test address, select and edit a message, copy it, edit questions and explicitly review. Then simulate a founder report and a sample reply. Neither is a customer.
3. Plan another mission, inspect prior decisions, try missing sources, offline, failed read or expiry under Sample conditions. Confirm or dismiss cancellation. Switching example clears local data.
4. Explore the five groups from the existing registry. Only three tools have synthetic preview support. All others show manual requirements and an explicit handoff to New. Opening a live manual tool is a separate action and normal product limits apply.

The two examples are UI fixtures, not two authenticated tenant tests. The service still owns durable history, clock, true evidence, safe retries, authorization and budget enforcement. This draft does not qualify a live pilot.
