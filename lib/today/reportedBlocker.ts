/** Deterministic, short-lived guidance from the founder's own latest blocked reflection. */
export const BLOCKER_RECOVERY_ID = "recover_reported_blocker";
const MAX_AGE_MS = 3 * 86_400_000;
export type BlockerKind = "no_reply" | "no_contact" | "access" | "time" | "budget" | "other";
export type ReportedBlockerRecovery = {
  key: string; kind: BlockerKind; observedAt: string;
  action: string; rationale: string; doneWhen: string; firstStep: string;
};
const STEPS: Record<BlockerKind, Omit<ReportedBlockerRecovery, "kind" | "key" | "observedAt">> = {
  no_reply: {
    action: "Review 1 unanswered message or request and draft a shorter follow-up with one clear question; don't send it yet.",
    rationale: "Your latest reflection reported a reply-related blocker. Change the ask before repeating the attempt.",
    doneWhen: "One revised follow-up is saved for review; no reply or customer interest is assumed.",
    firstStep: "Reopen the previous message and identify the question the recipient needs to answer.",
  },
  no_contact: {
    action: "Find 1 relevant person using a directory or community you can already access; save one public contact route.",
    rationale: "Your latest reflection reported difficulty finding someone to contact. Find a reachable person before assigning outreach.",
    doneWhen: "One relevant person and a public contact route are recorded, not counted as a conversation.",
    firstStep: "Open a directory or community you already have access to and search for your target audience.",
  },
  access: {
    action: "Identify 1 accessible way around the blocked task and write the smallest step you can take now.",
    rationale: "Your latest reflection reported an access or permission issue. A reachable alternative comes before more of the same task.",
    doneWhen: "One accessible route and its first step are recorded; the access problem is not marked resolved.",
    firstStep: "Name the resource you could not access and one alternative you can use without paying.",
  },
  time: {
    action: "Take a 10-minute slice of the blocked task and save one concrete piece of work; leave the rest unfinished.",
    rationale: "Your latest reflection reported a time constraint. Reduce the size of the task, not the importance of the goal.",
    doneWhen: "One small artifact is saved, with any unfinished part explicitly noted.",
    firstStep: "Reopen the blocked task and choose one piece you can finish in ten minutes.",
  },
  budget: {
    action: "Find 1 free alternative for the blocked task and record the smallest test you can run without spending.",
    rationale: "Your latest reflection reported a cost constraint. Test a path that does not require payment.",
    doneWhen: "One free option and an achievable test are written down; no purchase is made.",
    firstStep: "Write down the paid requirement and a resource you already have that could replace it.",
  },
  other: {
    action: "Write down 1 missing prerequisite from the blocked task and take the smallest step toward resolving it.",
    rationale: "Your latest reflection explicitly marked the task blocked. Address what stopped it instead of assuming you avoided it.",
    doneWhen: "One prerequisite and an attempted first step are recorded, including whether the blocker remains.",
    firstStep: "Reopen the reflection and identify what must be true before the task can move.",
  },
};
export function classifyReportedBlocker(text: string): BlockerKind {
  // Unrecognized notes get a clarification step, never an inferred diagnosis.
  const t = text.toLowerCase().replace(/[’‘]/g, "'");
  if (/\b(?:no|not enough|insufficient) (?:money|budget|funds)\b|\b(?:cannot|can't|couldn't|could not) afford\b|\btoo expensive\b/.test(t)) return "budget";
  if (/\b(?:no|not enough) time\b|\bran out of time\b|\b(?:couldn't|could not|didn't|did not) have time\b|\btime constraint\b/.test(t)) return "time";
  if (/\b(?:no (?:reply|replies|response|responses)|nobody (?:replied|responded)|no one (?:replied|responded)|(?:didn't|did not|haven't|have not) (?:receive|get) (?:a |any )?(?:reply|response|replies|responses))\b/.test(t)) return "no_reply";
  if (/\b(?:no (?:contacts?|leads?|prospects?)|(?:don't|do not|didn't|did not) know (?:anyone|anybody|who to contact)|(?:cannot|can't|couldn't|could not) find (?:any |a |one )?(?:prospects?|leads?|customers?|users?|people))\b/.test(t)) return "no_contact";
  if (/\b(?:no access|permission denied|access denied|(?:cannot|can't|couldn't|could not) (?:access|log in|sign in)|account (?:locked|not verified|unverified))\b/.test(t)) return "access";
  return "other";
}
export function latestReportedBlocker(
  rows: readonly Record<string, unknown>[],
  scope: { userId?: string; projectId?: string | null },
  now: Date,
  actionReports: readonly Record<string, unknown>[] = [],
): ReportedBlockerRecovery | null {
  if (!scope.userId || !scope.projectId || !Number.isFinite(now.getTime())) return null;
  const latest = rows
    .filter(r => r.user_id === scope.userId && r.project_id === scope.projectId &&
      typeof r.id === "string" && !!r.id.trim() && typeof r.created_at === "string" &&
      Number.isFinite(Date.parse(r.created_at)) && Date.parse(r.created_at) <= now.getTime())
    .map(r => ({ row: r, at: Date.parse(r.created_at as string) }))
    .sort((a, b) => b.at - a.at || String(b.row.id).localeCompare(String(a.row.id)))[0];
  if (!latest || now.getTime() - latest.at > MAX_AGE_MS || latest.row.outcome !== "blocked") return null;
  // The already-read operational action logs also carry exact-project completed reports.
  // A later completion supersedes this older guidance, but does not prove the blocker resolved.
  // Partial is deliberately excluded here: historical action logs map blocked to "partial".
  if (actionReports.some(r => r.user_id === scope.userId && r.project_id === scope.projectId &&
      r.outcome === "completed" && typeof r.created_at === "string" &&
      Date.parse(r.created_at) > latest.at && Date.parse(r.created_at) <= now.getTime())) return null;
  const blocker = typeof latest.row.blocker === "string" ? latest.row.blocker.trim() : "";
  if (!blocker || ["-", "none", "n/a", "unknown"].includes(blocker.toLowerCase())) return null;
  const kind = classifyReportedBlocker(blocker);
  // Never embed freeform blocker text in a new prompt/cache field.
  return { key: `${latest.row.id}:${latest.at}:${kind}`, kind, observedAt: new Date(latest.at).toISOString(), ...STEPS[kind] };
}
