import { reflectionReceipt, receiptProgress } from "./reflectionReceipt";

export const RECORDED_PROGRESS_LIMIT = 5;
export const PROGRESS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RecordedCheckin = { day: string; title: string; label: string; suggestedStep: string | null };
export type RecordedReflection = {
  id: string; day: string; title: string; label: string;
  note: { label: string; text: string } | null;
  suggestedStep: string | null;
};
export type RecordedProgress = { checkins: RecordedCheckin[]; reflections: RecordedReflection[] };

function day(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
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
    if (!row || !day(row.day_key)) return [];
    const title = displayText(row.task_title);
    if (!title) return [];
    // A check-in records what a founder reported, not proof of a business result.
    const outcome = row.outcome === "skipped" ? "abandoned" : row.outcome;
    const progress = receiptProgress(reflectionReceipt({ id: "checkin", outcome }));
    return [{
      day: row.day_key, title,
      label: progress?.label === "Reflection recorded" ? "Check-in recorded" : progress?.label ?? "Check-in recorded",
      suggestedStep: progress?.suggestedStep ?? null,
    }];
  });
}

export function recordedReflections(rows: readonly unknown[]): RecordedReflection[] {
  return rows.slice(0, RECORDED_PROGRESS_LIMIT).flatMap(value => {
    const row = rowObject(value);
    if (!row || !day(row.day_key) || typeof row.id !== "string" || !PROGRESS_UUID.test(row.id)) return [];
    const receipt = reflectionReceipt(row);
    const progress = receiptProgress(receipt);
    if (!receipt || !progress) return [];
    return [{
      id: receipt.id, day: row.day_key, title: displayText(receipt.today_action),
      label: progress.label,
      note: progress.primary ? { label: progress.primary.label, text: displayText(progress.primary.text) } : null,
      suggestedStep: progress.suggestedStep,
    }];
  });
}
