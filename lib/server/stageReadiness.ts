/**
 * lib/server/stageReadiness.ts
 *
 * The problem this fixes: BuildMind had three real, independently correct
 * signals about whether a founder is ready to move stages —
 *   1. stage-milestone completion   (lib/server/stageProgress.ts)
 *   2. typed evidence captured      (lib/server/stageEvidence.ts)
 *   3. reflection-confidence trend  (the 3-signal check in stageTransition.ts)
 * — but nothing combined them. A founder could tick every box in a stage
 * by doing busywork, see a green "stage complete" checkmark, and the
 * system would call that "ready" — even with zero real evidence and a
 * string of low-confidence reflections. Task completion proves work
 * happened. It doesn't prove the work meant anything. Evidence and
 * reflection-conviction are what were supposed to answer that, and they
 * existed, just disconnected from the actual readiness answer shown to
 * the founder.
 *
 * This file is now the ONE place all three combine into a single, honest,
 * three-tier answer — not a binary. `lib/server/stageTransition.ts` (the
 * Today nudge) and `app/api/project/level-up/route.ts` (the on-demand
 * Projects-page check) both call this, so they can't tell two different
 * stories about the same founder's readiness.
 *
 * The tiers are deliberately not a gate — every design doc in this
 * project has been consistent that manual stage selection stays a founder
 * override regardless of tier. The point of the tier is honesty in what's
 * SHOWN, not a new restriction on what's ALLOWED.
 */

import type { StageProgress } from "@/lib/server/stageProgress";
import { getStageEvidenceRequirement, computeStageEvidenceCompleteness, type StageEvidenceType } from "@/lib/server/stageEvidence";

export type ReadinessTier = "not_ready" | "checklist_only" | "ready";

/**
 * A founder needs at least half of a transition's 4 evidence slots filled
 * to count as "meaningfully evidenced" rather than "thin." Chosen as a
 * middle ground deliberately: requiring all 4 makes the review feel like a
 * form gate (the exact friction the evidence model was designed to avoid);
 * requiring just 1 makes "evidence captured" nearly meaningless. This is a
 * product number, not a derived constant — revisit it with real usage data
 * once the tier has been live for a while, the same way the evidence pilot
 * itself was meant to evolve from real submissions rather than upfront guessing.
 */
const EVIDENCE_BAR_FRACTION = 0.5;

/** Same bar `shouldPromptStageTransition` in lib/stages/index.ts already used — kept identical on purpose so the two never disagree about what "enough reflection" means. */
const REFLECTION_MIN_COUNT = 3;
const REFLECTION_MIN_AVG_CONFIDENCE = 3.5;
const REFLECTION_MAX_OVERRIDES = 2;

export interface StageReadinessEvidence {
  filledSlots: number;
  totalSlots: number;
  meetsBar: boolean;
  /** At least one filled slot is something other than the founder's own opinion (a number, a document, an experiment, or recorded MRR). */
  hasHardEvidence: boolean;
  missingLabels: string[];
}

export interface StageReadinessReflection {
  count: number;
  /** Number of actual 1–5 scores, not a neutral score imputed for legacy rows. */
  confidenceCount: number;
  avgConfidence: number | null;
  overrides: number;
  meetsBar: boolean;
}

export interface StageReadiness {
  tier: ReadinessTier;
  currentStage: string;
  nextStage: string | null;
  stageProgress: StageProgress;
  /** null only when nextStage is null (already at the terminal stage) — every real forward transition has a requirement. */
  evidence: StageReadinessEvidence | null;
  reflection: StageReadinessReflection;
  headline: string;
  detail: string;
}

/**
 * The confidence column was added nullable to existing reflection rows
 * (20260502000000_agentic_upgrades.sql); newer reflect-action submissions
 * require a real integer 1–5. A legacy NULL is unknown, not a score of 3.
 * Keep total check-ins separate from the count of measured confidence.
 */
export function summarizeStageReflectionConfidence(rows: readonly { confidence?: number | null }[]) {
  const scores = rows.map(row => row.confidence).filter((score): score is number =>
    typeof score === "number" && Number.isInteger(score) && score >= 1 && score <= 5);
  return {
    reflectionCount: rows.length,
    confidenceCount: scores.length,
    avgConfidence: scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length * 10) / 10 : null,
  };
}

export function computeStageReadiness(input: {
  stageProgress: StageProgress;
  nextStage: string | null;
  evidenceRows: { evidence_type: StageEvidenceType }[];
  reflectionCount: number;
  /** Optional for legacy callers that already supplied an average of scored rows. */
  confidenceCount?: number;
  avgConfidence: number | null;
  overrides: number;
  derivedSlotKeys?: readonly string[];
}): StageReadiness {
  const { stageProgress, nextStage, evidenceRows, reflectionCount, avgConfidence, overrides } = input;
  const currentStage = stageProgress.stage;

  const confidenceCount = avgConfidence === null ? 0 : Math.max(0, Math.min(reflectionCount, input.confidenceCount ?? reflectionCount));
  const reflection: StageReadinessReflection = {
    count: reflectionCount,
    confidenceCount,
    avgConfidence,
    overrides,
    meetsBar:
      confidenceCount >= REFLECTION_MIN_COUNT &&
      avgConfidence !== null &&
      avgConfidence > REFLECTION_MIN_AVG_CONFIDENCE &&
      overrides < REFLECTION_MAX_OVERRIDES,
  };

  let evidence: StageReadinessEvidence | null = null;
  if (nextStage) {
    const requirement = getStageEvidenceRequirement(currentStage, nextStage);
    if (requirement) {
      const completeness = computeStageEvidenceCompleteness(requirement, evidenceRows, input.derivedSlotKeys ?? []);
      const bar = Math.ceil(requirement.slots.length * EVIDENCE_BAR_FRACTION);
      // Opinion alone can't clear the bar: "I think it's ready" twice is not evidence.
      const hasHardEvidence = requirement.slots.some(
        s => completeness.filledSlotKeys.includes(s.key) && s.acceptedTypes.some(t => t !== "founder_judgment"),
      );
      evidence = {
        filledSlots: completeness.filledSlotKeys.length,
        totalSlots: requirement.slots.length,
        hasHardEvidence,
        meetsBar: completeness.filledSlotKeys.length >= bar && hasHardEvidence,
        missingLabels: requirement.slots
          .filter(s => completeness.missingSlotKeys.includes(s.key))
          .map(s => s.label),
      };
    }
  }

  // A terminal stage has no forward transition. Keep the historical internal
  // tier (not_ready means no eligible forward move), but never tell a founder
  // to finish work for a nonexistent next stage.
  if (!nextStage) {
    return {
      tier: "not_ready", currentStage, nextStage, stageProgress, evidence, reflection,
      headline: currentStage + " is the final stage — no forward transition to assess.",
      detail: "The stage label alone does not prove revenue or profitability. Review actual business outcomes and choose your next execution priority in BuildMind.",
    };
  }
  // --- Tier decision ---
  if (!stageProgress.isComplete) {
    return {
      tier: "not_ready",
      currentStage, nextStage, stageProgress, evidence, reflection,
      headline: `${stageProgress.completedMilestones}/${stageProgress.totalMilestones} ${currentStage} milestones done.`,
      detail: stageProgress.totalMilestones > 0
        ? "Finish the rest before this counts as a real stage transition."
        : `No milestones are tagged to ${currentStage} yet — nothing to measure.`,
    };
  }

  const evidenceOk = evidence ? evidence.meetsBar : true;
  const reflectionOk = reflection.meetsBar;

  if (evidenceOk && reflectionOk) {
    return {
      tier: "ready",
      currentStage, nextStage, stageProgress, evidence, reflection,
      headline: `Ready for ${nextStage} — milestones done, evidence captured, and your reflections back it up.`,
      detail: evidence
        ? `${evidence.filledSlots}/${evidence.totalSlots} evidence items · avg confidence ${avgConfidence}/5 over ${confidenceCount} scored reflections.`
        : `Avg confidence ${avgConfidence}/5 over ${confidenceCount} scored reflections.`,
    };
  }

  // Checklist done, but thin on evidence and/or conviction — the tier this
  // exists to surface honestly instead of silently calling it "ready."
  const gaps: string[] = [];
  if (evidence && !evidence.meetsBar) {
    if (evidence.filledSlots >= Math.ceil(evidence.totalSlots * EVIDENCE_BAR_FRACTION) && !evidence.hasHardEvidence) {
      gaps.push("Evidence: so far it is only your own judgment. Add one real number, document or experiment.");
    } else gaps.push(
      `Evidence: ${evidence.filledSlots}/${evidence.totalSlots} captured — still missing ${evidence.missingLabels.slice(0, 2).join(", ")}${evidence.missingLabels.length > 2 ? ", and more" : ""}.`,
    );
  }
  if (!reflection.meetsBar) {
    if (reflection.confidenceCount < REFLECTION_MIN_COUNT) {
      gaps.push(`Reflections: ${reflection.confidenceCount} of ${reflection.count} recent check-ins have actual confidence scores (need ${REFLECTION_MIN_COUNT} scored reflections in the last 7 days).`);
    } else if (reflection.avgConfidence !== null && reflection.avgConfidence <= REFLECTION_MIN_AVG_CONFIDENCE) {
      gaps.push(`Reflections: averaging ${reflection.avgConfidence}/5 confidence — a bit low to call this solid yet.`);
    } else if (reflection.overrides >= REFLECTION_MAX_OVERRIDES) {
      gaps.push(`Reflections: ${reflection.overrides} skipped/overridden checks this week.`);
    }
  }

  return {
    tier: "checklist_only",
    currentStage, nextStage, stageProgress, evidence, reflection,
    headline: `Checklist done for ${currentStage} — that's necessary, not proof.`,
    detail: gaps.join(" "),
  };
         }
