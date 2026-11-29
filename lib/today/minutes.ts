/**
 * lib/today/minutes.ts: one time for the task, everywhere.
 * The task sentence, the time label and the focus timer used to disagree (30 in the sentence,
 * 60 from the task type, 45 from the timer preset). When the sentence states exactly one
 * number of minutes, that number wins. Otherwise the task type's time is used.
 */
const MINUTES_RE = /\b(\d{1,3})\s*(?:-|–|to)?\s*(\d{1,3})?\s*(?:minutes?|mins?)\b/gi;

export function statedMinutes(action: string): number | null {
  const found = new Set<number>();
  for (const m of action.matchAll(MINUTES_RE)) {
    const high = Number(m[2] ?? m[1]);
    if (high >= 5 && high <= 180) found.add(high);
  }
  return found.size === 1 ? [...found][0] : null;
}

export function taskMinutes(action: string, missionMinutes: number, cap?: number | null): number {
  // The cap only trims the task type's default. A time the sentence states stays, so the label
  // never contradicts the task text (the prompt already tells the model to fit the limit).
  const stated = statedMinutes(action);
  if (stated !== null) return stated;
  return cap && cap > 0 ? Math.min(missionMinutes, cap) : missionMinutes;
}

/** The default for a task that states no time and has no task type to take one from. Same as a swapped action. */
export const DEFAULT_TASK_MINUTES = 20;

/**
 * One label for the task's time, used by the card, the briefing and the focus timer.
 * A time the sentence states wins; otherwise a stored value is kept but a range ("30-60 minutes")
 * becomes its low end, which is what the timer starts at; with nothing usable it is the default.
 */
export function timeLabel(action: string, stored?: string | null): string {
  const stated = statedMinutes(action);
  if (stated !== null) return `${stated} min`;
  const m = (stored ?? "").toLowerCase().match(/(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?\s*(hours?|hrs?|h\b|minutes?|mins?|m\b)/);
  if (m) {
    const n = Math.round(/^h/.test(m[2]) ? Number(m[1]) * 60 : Number(m[1]));
    if (n >= 5 && n <= 180) return `${n} min`;
  }
  return `${DEFAULT_TASK_MINUTES} min`;
}
