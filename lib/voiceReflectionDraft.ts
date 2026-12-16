export type VoiceReflectionDraft = { transcript: string; action: string; outcome: string; takeaway: string; blocker?: string };
export type TypedReflectionDraft = { whatTried: string; whatHappened: string; whatLearned: string; blocker?: string };
export type ReflectionVoiceScope = { ownerId: string; projectId: string; taskId: string; dayKey: string };

export const REFLECTION_VOICE_FIELD_LIMIT = 500;
export const REFLECTION_VOICE_DESTINATIONS = {
  action: { field: "whatTried", label: "What did you actually try?" },
  outcome: { field: "whatHappened", label: "What concretely happened?" },
  takeaway: { field: "whatLearned", label: "What did you learn?" },
  blocker: { field: "blocker", label: "What exactly is blocking you?" },
} as const;
export function voiceScopeKey(scope: ReflectionVoiceScope) {
  if (![scope.ownerId, scope.projectId, scope.taskId].every(value => value.trim()) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(scope.dayKey)) return null;
  return JSON.stringify([scope.ownerId, scope.projectId, scope.taskId, scope.dayKey]);
}

/** Text only. Leave existing typed fields exactly as written; refuse to truncate voice text silently. */
export function applyVoiceDraft(current: TypedReflectionDraft, review: VoiceReflectionDraft) {
  const suggestions = {
    whatTried: review.action.trim(), whatHappened: review.outcome.trim(), whatLearned: review.takeaway.trim(), blocker: review.blocker?.trim() ?? "",
  };
  const next = { ...current };
  const skipped: Array<{ field: keyof TypedReflectionDraft; reason: "typed" | "too_long" | "unavailable" }> = [];
  let added = 0;
  for (const field of Object.keys(suggestions) as Array<keyof TypedReflectionDraft>) {
    const suggestion = suggestions[field];
    if (!suggestion) continue;
    const existing = current[field];
    if (existing === undefined) {
      skipped.push({ field, reason: "unavailable" });
      continue;
    }
    if (existing.trim()) {
      if (existing.trim() !== suggestion) skipped.push({ field, reason: "typed" });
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

type VoiceDestination = keyof typeof REFLECTION_VOICE_DESTINATIONS;
const ROUTING_CUES = {
  blocker: /^(?:i(?:['’]m| am| was| got) (?:still )?(?:blocked|stuck)\b|(?:i|we) (?:can['’]t|cannot|couldn['’]t|could not) (?:access|open|connect|log in|sign in|proceed|continue)\b|(?:the|my|our) (?:main )?(?:blocker|roadblock) (?:is|was)\b|what (?:blocked me|got in the way) (?:is|was)\b|blocker\s*:|(?:the|my|our) [^.!?]{2,48}? (?:kept failing|would(?: not|n['’]t) (?:load|open|connect|work))\b)/i,
  takeaway: /^(?:(?:i|we) (?:learned|learnt|realized|realised|noticed|figured out)\b|(?:my|our|the) (?:main )?(?:takeaway|lesson) (?:is|was)\b|(?:takeaway|learning|lesson)\s*:|(?:it )?turns? out\b)/i,
  outcome: /^(?:(?:i|we) (?:got|received|heard back|saw)\b|(?:only )?(?:no one|nobody|none|they|everyone|someone|\d+|one|two|three|four|five|six|seven|eight|nine|ten)(?: of them)? (?:(?:has|have) )?(?:replied|responded|signed up|answered|clicked|booked|followed up|got back to (?:me|us))\b|(?:they|he|she|someone) (?:did not|didn['’]t) (?:reply|respond|sign up|answer|click|book|follow up)\b|(?:no|zero) (?:replies|responses|signups)\b|(?:result|outcome|what happened)\s*:)/i,
  action: /^(?:(?:(?:today|yesterday)\s*,?\s+)?(?:i|we) (?:(?:tried|attempted|did|worked on|tested|messaged|emailed|called|contacted|posted|published|drafted|wrote|sent|reached out|followed up|built|shipped|launched|shared|interviewed|asked|ran|reviewed|updated|fixed|tracked|checked|created|recorded|spoke (?:to|with)|talked (?:to|with))|(?:did not|didn['’]t) (?:try|test|message|email|call|contact|post|publish|draft|write|send|reach out|follow up|build|ship|launch|share|interview|ask|run|review|update|fix|track|check|create|record))\b|(?:action|what i tried|what i did)\s*:)/i,
} satisfies Record<VoiceDestination, RegExp>;

function stripSpokenFillers(text: string) {
  return text.trim().replace(/^(?:(?:so|well|um|uh)[, ]+){1,3}/i, "");
}

function voiceDestination(fragment: string): VoiceDestination | undefined {
  const text = stripSpokenFillers(fragment);
  if (!text || text.endsWith("?")) return undefined;
  return (Object.keys(ROUTING_CUES) as VoiceDestination[]).find(key => ROUTING_CUES[key].test(text));
}

/** Hide quoted separators without modifying source offsets or confusing contractions with quotes. */
function maskQuotedText(input: string): string {
  let close: string | undefined;
  let result = "";
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    const apostrophe = (char === "'" || char === "’") && /[\p{L}\p{N}]/u.test(input[i - 1] ?? "") &&
      /[\p{L}\p{N}]/u.test(input[i + 1] ?? "");
    if (close) {
      if (char === close && !apostrophe) close = undefined;
      result += "_";
    } else if (char === '"' || char === "“" || char === "‘" ||
      (char === "'" && !/[\p{L}\p{N}]/u.test(input[i - 1] ?? "") && input.indexOf("'", i + 1) !== -1)) {
      close = char === "“" ? "”" : char === "‘" ? "’" : char;
      result += "_";
    } else {
      result += char;
    }
  }
  return result;
}

/** Route recognizable excerpts only. Nothing is rewritten or sent to a model. */
export function suggestVoiceReflectionFields(transcript: string): VoiceReflectionDraft & { blocker: string; unassigned: string[] } {
  const sorted: Record<VoiceDestination, string[]> = { action: [], outcome: [], takeaway: [], blocker: [] };
  const unassigned: string[] = [];
  const masked = maskQuotedText(transcript);
  const put = (fragment: string) => {
    const text = fragment.trim();
    if (!text) return;
    const field = voiceDestination(text);
    (field ? sorted[field] : unassigned).push(text);
  };
  function routeSentence(from: number, to: number) {
    const sentence = transcript.slice(from, to);
    let start = 0;
    // Do not extract independent-looking events from a conditional or attributed sentence.
    if (/^\s*(?:if|unless|suppose|what if|(?:i|we) (?:heard|said|told|read) (?:that )?)\b/i.test(stripSpokenFillers(sentence)) &&
        !voiceDestination(sentence)) {
      put(sentence);
      return;
    }
    const clauses = /(?:,\s*(?:(?:and|but|so|then)\s+)?|;\s*|\s+(?:and|but|so|then)\s+)/gi;
    for (const separator of masked.slice(from, to).matchAll(clauses)) {
      const next = separator.index + separator[0].length;
      if (voiceDestination(sentence.slice(next))) {
        put(sentence.slice(start, separator.index));
        start = next;
      }
    }
    put(sentence.slice(start));
  }
  let start = 0;
  for (const end of masked.matchAll(/[.!?]+(?=\s|$)|[\r\n]+/g)) {
    const position = end.index + end[0].length;
    routeSentence(start, position);
    start = position;
  }
  routeSentence(start, transcript.length);
  return {
    transcript, action: sorted.action.join("\n"), outcome: sorted.outcome.join("\n"),
    takeaway: sorted.takeaway.join("\n"), blocker: sorted.blocker.join("\n"), unassigned,
  };
}
