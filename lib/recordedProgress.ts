import { reflectionReceipt, receiptProgress } from "./reflectionReceipt";

export const RECORDED_PROGRESS_LIMIT = 5;
export const PROGRESS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RecordedCheckin = { day: string; recordedAt: string | null; title: string; label: string; suggestedStep: string | null };
export type RecordedReflection = {
  id: string; day: string; recordedAt: string | null; title: string; label: string;
  note: { label: string; text: string } | null;
  suggestedStep: string | null;
};
export type RecordedProgress = { checkins: RecordedCheckin[]; reflections: RecordedReflection[] };

export function isRecordedDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function recordedAt(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/** Never let an earlier same-day blocker outrank a later committed report. */
export function suggestedRecordedStep(data: RecordedProgress): string | null {
  const records = [...data.checkins, ...data.reflections];
  if (!records.length) return null;
  const exact = records.every(r => !!r.recordedAt);
  if (exact) {
    const latestAt = Math.max(...records.map(r => Date.parse(r.recordedAt!)));
    const latest = records.filter(r => Date.parse(r.recordedAt!) === latestAt);
    if (latest.every(r => r.suggestedStep === latest[0].suggestedStep)) return latest[0].suggestedStep;
  } else {
    // A legacy record without a time can only be ordered by its recorded day.
    const latestDay = records.reduce((a, r) => r.day > a ? r.day : a, "");
    const latest = records.filter(r => r.day === latestDay);
    if (latest.every(r => r.suggestedStep === latest[0].suggestedStep)) return latest[0].suggestedStep;
    if (latest.every(r => !!r.recordedAt)) return suggestedRecordedStep({checkins: latest, reflections: []});
  }
  // Different outcomes at the same undetermined time: avoid implying which happened last.
  return "Review the saved records before choosing what to do next.";
}

function displayText(value: unknown, limit = 280): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > limit ? text.slice(0, limit - 1) + "…" : text;
}

function rowObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

export function recordedCheckins(rows: readonly unknown[]): RecordedCheckin[] {
  return rows.slice(0, RECORDED_PROGRESS_LIMIT).flatMap(value => {
    const row = rowObject(value);
    if (!row || !isRecordedDay(row.day_key)) return [];
    const title = displayText(row.task_title);
    if (!title) return [];
    // A check-in records what a founder reported, not proof of a business result.
    const outcome = row.outcome === "skipped" ? "abandoned" : row.outcome;
    const progress = receiptProgress(reflectionReceipt({ id: "checkin", outcome }));
    return [{
      day: row.day_key, recordedAt: recordedAt(row.created_at), title,
      label: progress?.label === "Reflection recorded" ? "Check-in recorded" : progress?.label ?? "Check-in recorded",
      suggestedStep: progress?.suggestedStep ?? null,
    }];
  });
}

export function recordedReflections(rows: readonly unknown[]): RecordedReflection[] {
  return rows.slice(0, RECORDED_PROGRESS_LIMIT).flatMap(value => {
    const row = rowObject(value);
    if (!row || !isRecordedDay(row.day_key) || typeof row.id !== "string" || !PROGRESS_UUID.test(row.id)) return [];
    const receipt = reflectionReceipt(row);
    const progress = receiptProgress(receipt);
    if (!receipt || !progress) return [];
    return [{
      id: receipt.id, day: row.day_key, recordedAt: recordedAt(row.created_at), title: displayText(receipt.today_action),
      label: progress.label,
      note: progress.primary ? { label: progress.primary.label, text: displayText(progress.primary.text) } : null,
      suggestedStep: progress.suggestedStep,
    }];
  });
}
