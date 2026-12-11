import type { CheckInOutcome } from "@/lib/taskOutcome";

export type PendingTodayCheckIn = {
  scope: string;
  operationId: string;
  dayKey: string;
  createdAt: number;
  outcome: Extract<CheckInOutcome, "completed" | "blocked" | "partial" | "learned">;
  stage: string;
  projectId: string;
  taskTitle: string;
  log_row_id: string | null;
  recommendation_id: string | null;
};

export async function lookupCheckInReceipt(pending: PendingTodayCheckIn): Promise<"saved" | "missing" | "unavailable"> {
  const { scope: _scope, createdAt: _createdAt, ...original } = pending;
  try {
    const response = await fetch("/api/founder-context/task-complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...original, confirmOnly: true }),
    });
    if (response.ok && (await response.json()).ok) return "saved";
    return response.status === 404 ? "missing" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export function PendingCheckInReceipt({
  pending, activeProjectId, busy, mayDismiss, onCheck, onDismiss,
}: {
  pending: PendingTodayCheckIn | null;
  activeProjectId?: string;
  busy: boolean;
  mayDismiss: boolean;
  onCheck: (pending: PendingTodayCheckIn) => void;
  onDismiss: () => void;
}) {
  if (!pending?.taskTitle || pending.projectId !== activeProjectId) return null;
  return (
    <div style={{ fontSize: 13, marginBottom: 12 }}>
      <p>Check-in awaiting confirmation ({pending.dayKey}): {pending.taskTitle}</p>
      <button type="button" disabled={busy} onClick={() => onCheck(pending)}>Check saved receipt</button>
      {mayDismiss && <button type="button" disabled={busy} onClick={onDismiss}>Dismiss reminder</button>}
    </div>
  );
}
