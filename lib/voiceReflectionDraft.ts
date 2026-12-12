export type VoiceReflectionDraft = { transcript: string; action: string; outcome: string; takeaway: string };
export type TypedReflectionDraft = { whatTried: string; whatHappened: string; whatLearned: string };
export type ReflectionVoiceScope = { ownerId: string; projectId: string; taskId: string; dayKey: string };

export const REFLECTION_VOICE_FIELD_LIMIT = 500;
export const REFLECTION_VOICE_DESTINATIONS = {
  action: { field: "whatTried", label: "What did you actually try?" },
  outcome: { field: "whatHappened", label: "What concretely happened?" },
  takeaway: { field: "whatLearned", label: "What did you learn?" },
} as const;
export function voiceScopeKey(scope: ReflectionVoiceScope) {
  if (![scope.ownerId, scope.projectId, scope.taskId].every(value => value.trim()) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(scope.dayKey)) return null;
  return JSON.stringify([scope.ownerId, scope.projectId, scope.taskId, scope.dayKey]);
}

/** Text only. Leave existing typed fields exactly as written; refuse to truncate voice text silently. */
export function applyVoiceDraft(current: TypedReflectionDraft, review: VoiceReflectionDraft) {
  const suggestions = {
    whatTried: review.action.trim(), whatHappened: review.outcome.trim(), whatLearned: review.takeaway.trim(),
  };
  const next = { ...current };
  const skipped: Array<{ field: keyof TypedReflectionDraft; reason: "typed" | "too_long" }> = [];
  let added = 0;
  for (const field of Object.keys(suggestions) as Array<keyof TypedReflectionDraft>) {
    const suggestion = suggestions[field];
    if (!suggestion) continue;
    if (current[field].trim()) {
      if (current[field].trim() !== suggestion) skipped.push({ field, reason: "typed" });
      continue;
    }
    if (suggestion.length > REFLECTION_VOICE_FIELD_LIMIT) {
      skipped.push({ field, reason: "too_long" });
      continue;
    }
    next[field] = suggestion;
    added++;
  }
  return { next, skipped, added };
}
