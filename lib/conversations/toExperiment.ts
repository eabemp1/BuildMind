/**
 * lib/conversations/toExperiment.ts: a status the founder sets in the conversation tracker is something they confirm
 * happened, so it is also recorded as evidence in their running experiment. Nothing is inferred: "to contact" records nothing,
 * and a person is only counted for the state the founder moved them to. Retry-safe: one entry per person and state.
 */
import type { EventKind } from "@/lib/experiments";
import type { PersonStatus } from "@/lib/conversations/track";

const MAP: Partial<Record<PersonStatus, { kind: EventKind; detail: string }>> = {
  sent: { kind: "sent", detail: "Message sent (from the conversation tracker)" },
  replied: { kind: "replied", detail: "Replied (from the conversation tracker)" },
  booked: { kind: "booked", detail: "Call booked (from the conversation tracker)" },
  done: { kind: "conversation", detail: "Had the conversation (from the conversation tracker)" },
  no_reply: { kind: "no_reply", detail: "No reply (from the conversation tracker)" },
};

/** Pure: the experiment entry for a tracker status, or null when nothing should be recorded. */
export function eventForStatus(personId: string, name: string, status: PersonStatus, notes?: string | null): { who: string; kind: EventKind; detail: string; clientKey: string } | null {
  const m = MAP[status];
  if (!m || !name.trim()) return null;
  const n = (notes ?? "").replace(/\s+/g, " ").trim();
  const detail = status === "done" && n ? `${m.detail}. Notes: ${n}`.slice(0, 400) : m.detail;
  return { who: name.trim().slice(0, 80), kind: m.kind, detail, clientKey: `conv-${personId}-${status}` };
}
