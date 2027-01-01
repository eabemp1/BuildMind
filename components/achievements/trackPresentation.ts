import type { Achievement, AchievementCardState, AchievementStats, AchievementTrack } from "@/lib/achievements";

/** Presentation only: earned IDs, never a score or a threshold, confirm a badge. */
export function getTrackPresentation(track: AchievementTrack, stats: AchievementStats | null, unlocked: ReadonlySet<string>) {
  const tiers = track.achievements;
  const earned = tiers.filter(tier => unlocked.has(tier.id));
  const level = earned.length;
  const next = tiers.find(tier => !unlocked.has(tier.id)) ?? null;
  const isMaxed = next === null;
  const shown = next ?? tiers[tiers.length - 1];
  // A stale/missing earlier tier must never substitute a different, unearned medal.
  const heldTier: Achievement | null = earned[earned.length - 1] ?? null;
  const secretNext = !!next?.secret;
  const raw = !secretNext && next?.progress && stats ? next.progress(stats) : null;
  const progress = raw && Number.isFinite(raw.current) && Number.isFinite(raw.target) && raw.target > 0
    ? { current: Math.min(raw.target, Math.max(0, raw.current)), target: raw.target }
    : null;
  const started = !!progress && progress.current > 0;
  const thresholdMet = !!progress && progress.current >= progress.target;
  const near = !thresholdMet && !!progress && progress.current / progress.target >= 0.8;
  const cardState: AchievementCardState = isMaxed
    ? "unlocked"
    : near
      ? "nearly_there"
      : level > 0 || started
        ? "in_progress"
        : "locked";
  return {
    level, isMaxed, shown, heldTier, secretNext, progress, thresholdMet, near, cardState,
    statusLabel: isMaxed ? "Earned" : cardState === "locked" ? "Locked" : "In progress",
    progressLabel: thresholdMet ? "Threshold met, not earned yet" : near ? "Almost there" : "Next tier",
    medalState: heldTier ? "unlocked" as const : started ? "progress" as const : "locked" as const,
  };
}
