/**
 * Keep Today copy on one actual communication channel without another model call.
 * Generated conflicting free text fails the rubric; cached text is never rewritten
 * in storage, because the original action string is part of the check-in identity.
 */
import { allNamedPlatforms, channelLabel } from "@/lib/today/platformInText";

const PEOPLE_KINDS = new Set(["outreach", "publish", "interview", "follow_up"]);
const PEOPLE_ACTION = /\b(?:tweet(?:s|ing)?|retweet(?:s|ing)?|post|publish|dm|message|email|e-mail|contact|reach out|follow up|interview|call|tag)\b/i;
const one = (text: string | undefined) => {
  const names = allNamedPlatforms(text ?? "");
  return names.length === 1 ? names[0] : null;
};
const distinct = (names: string[], canonical: string) => names.some(p => p !== canonical);

/** Only undo our own trailing " — on [channel]" composition, never arbitrary prose. */
export function repairAddedChannel(action: string): string {
  const m = action.match(/^(.+?)\s+[—–-]\s+on\s+([A-Za-z][A-Za-z .\/-]{0,30})[.]?$/);
  if (!m) return action;
  const actual = one(m[1]);
  const supplied = channelLabel(m[2]);
  if (!actual || !supplied || actual === supplied) return action;
  return m[1].replace(/[.!?]\s*$/, "") + ".";
}

/** A draft may talk *about* another platform. Only delivery instructions count. */
function draftDestinations(draft: string | undefined): string[] {
  const text = draft ?? "";
  const instructions = text.split(/[.!?\n;]+/).filter(s =>
    /^\s*(?:(?:please|then|now)\s+)?(?:open|visit|go to|find|send|post|publish|paste|share|reply|message|dm|contact|tag|tweet|retweet|email)\b/i.test(s)
    || /\b(?:please|can you|could you|you can)\s+(?:dm|message|send|reply|contact|reach|post|share|email)\b/i.test(s)
  );
  return allNamedPlatforms(instructions.join("\n"));
}

export interface ChannelFields {
  action: string;
  platform?: string;
  firstStep?: string;
  doneWhen?: string;
  message?: string;
  hasDraft?: boolean;
  missionKind?: string;
  why?: string;
  missionReasons?: string[];
}

export function usesCommunicationChannel(action: string, missionKind?: string): boolean {
  return missionKind ? PEOPLE_KINDS.has(missionKind) : PEOPLE_ACTION.test(action);
}

/** A clear task beats metadata; a specific first move beats an ungrounded field. */
export function chooseTodayChannel(data: ChannelFields): string | null {
  const task = allNamedPlatforms(data.action);
  if (task.length === 1) return task[0];
  if (task.length > 1) return null;
  const step = allNamedPlatforms(data.firstStep ?? "");
  if (step.length === 1) return step[0];
  if (step.length > 1) return null;
  // Metadata may describe a legitimate choice of contact routes. It is not
  // a verified preference for whichever option appears first.
  return /\b(?:or|whichever|whatever)\b/i.test(data.platform ?? "") ? null : one(data.platform);
}

/** New AI output with inconsistent task/step/done/delivery is rejected, not paraphrased. */
export function hasChannelConflict(data: ChannelFields): boolean {
  if (!usesCommunicationChannel(data.action, data.missionKind)) return false;
  const task = allNamedPlatforms(data.action);
  const step = allNamedPlatforms(data.firstStep ?? "");
  const done = allNamedPlatforms(data.doneWhen ?? "");
  const draft = draftDestinations(data.message);
  if ([task, step, done, draft].some(a => a.length > 1)) return true;
  const channel = chooseTodayChannel(data);
  if (!channel) return false;
  return distinct([...task, ...step, ...done, ...draft], channel);
}

const staleClock = /^(?:It's the middle of the night where you are\.|It's very late\.)\s*/i;
function withoutClockAssertion<T extends ChannelFields>(data: T): T {
  // These exact deterministic sentences described the hour at selection time,
  // but Today's cached recommendation can be opened several hours later.
  const why = data.why?.replace(staleClock, "");
  const reasons = data.missionReasons?.map(r => r.replace(staleClock, "").replace(/^So this is /, "This is ")).filter(Boolean);
  return {
    ...data,
    ...(typeof data.why === "string" ? { why: why || "This task was selected as a manageable next step." } : {}),
    ...(data.missionReasons ? { missionReasons: reasons } : {}),
  };
}

/**
 * Presentation only for old stored actions; never persist this clone or use
 * its action text as a receipt/skip/replacement ID. New output is cohered
 * before the server logs its canonical action, so new identity stays intact.
 */
export function cohereTodayPresentation<T extends ChannelFields>(data: T): T {
  const repaired = repairAddedChannel(data.action);
  let out = withoutClockAssertion({ ...data, action: repaired });
  if (!usesCommunicationChannel(repaired, data.missionKind)) return out;
  const canonical = chooseTodayChannel(out);
  if (canonical) {
    out = { ...out, platform: canonical };
    if (distinct(allNamedPlatforms(out.firstStep ?? ""), canonical)) {
      // Do not invent a different recipient or message. A neutral first move
      // retains the task and destination; the model's incompatible step is gone.
      out = { ...out, firstStep: "Start by preparing the first part of this task on " + canonical + "." };
    }
    if (distinct(allNamedPlatforms(out.doneWhen ?? ""), canonical)) out = { ...out, doneWhen: "" };
    if (distinct(draftDestinations(out.message), canonical)) out = { ...out, message: "", hasDraft: false };
  } else if (allNamedPlatforms(out.platform ?? "").length > 1) {
    // A fallback saying "choose the app you already use" is a choice, not a
    // license to pick a random first platform from several unverified choices.
    out = { ...out, platform: "" };
  }
  return out;
}
