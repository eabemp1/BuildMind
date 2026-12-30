# Recovery outcome receipt qualification (draft, not deployed)

The previous route incorrectly attempted to observe a completed recommendation on activation, even though a founder had taken no action. A later PATCH had no active-mission identity and could award +4 momentum repeatedly. Inactivity missions were not persisted and project binding was missing.

This increment preserves the recovery experience while correcting its accounting:

- The only authority is a service-role-only receipt keyed to the authenticated founder and owned project, with an immutable mission ID and original mission text. Refreshing/resuming on another device reads the same mission rather than generating a replacement. Opening or beginning a mission never records completion, XP or momentum. Legacy flags without an exact project-bound receipt do not create synthetic historical completion.
- Explicit founder confirmation plus a short note is required to mark the mission completed; the note is a self-reported action, not verified external evidence or a completed Today task. Partial, blocked and dismissed are distinct zero-credit outcomes. No automated outreach or inferred sale.
- The database locks the same owner key as the existing Today receipt flow and the context/project rows before finalization. The receipt, score bump (at most 4), project mirror and recovery state commit in one transaction. Replay of the exact outcome and note returns the exact receipt; a different outcome or project is rejected. Same inactivity episode, same/older risk evidence, foreign owners and missing missions cannot grant credit.
- The current project is checked before display and mutation, with late old-project responses ignored. Failure does not show completion; evidence stays available for retry. New recovery receipt records are included in the existing owner-scoped export. Evidence notes should not contain names/contact details.
- No historical false completion rows are deleted or rewritten: there is no reliable basis to infer which reflected actual action.

The migration is additive and requires hosted schema/role verification, native concurrency qualification and an actual private signed-in workflow before release. Rollback callers before removing the functions/table. No production migration, provider or deployment performed.

The requested opt-in repeated-skip behavioural pilot (explicit reason categories, smaller action, opt-out/holdout, seven-day independently scoped evidence/dismissal measurement) is a **separate increment**. This fix does not enable or claim that pilot or generate psychological interpretations.
