/**
 * lib/discovery/approval.ts: the record that makes approving a Discovery check recoverable.
 * Approving does two writes in two tables (Today's task, the Discovery decision). Each approval has an id and one ledger
 * row in user_behavior_state (no schema change). The ledger says how far the approval got and what Today looked like before,
 * so a failed second write can be undone (only while our write is still the current revision) or finished on retry, and a
 * retry never writes Today twice or over a newer task.
 */
type Admin = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export type LedgerState = "started" | "today_written" | "done" | "reverted" | "abandoned";
export interface Ledger {
  explorationId: string;
  projectId: string;
  day: string;
  /** Normalised approved text. A retry must carry the same one. */
  approved: string;
  replaced: string | null;
  state: LedgerState;
  /** The Today cache revision (updated_at) this approval created. Null when Today already held the same task for the project and day. */
  todayStamp: string | null;
  /** Today's cache row before this approval (null = there was none), for an undo. */
  previous: { value: unknown; updated_at: string | null } | null;
}

export const ledgerKey = (approvalId: string) => `discovery_approval:${approvalId}`;

export async function readLedger(admin: Admin, userId: string, approvalId: string): Promise<Ledger | null> {
  const { data, error } = await admin.from("user_behavior_state").select("value").eq("user_id", userId).eq("key", ledgerKey(approvalId)).maybeSingle();
  if (error) throw new Error(error.message ?? "Could not read the approval record");
  return (data?.value as Ledger | undefined) ?? null;
}

/** Creates the ledger row, or updates it if this approval id already has one. Throws on a database error. */
export async function putLedger(admin: Admin, userId: string, approvalId: string, value: Ledger): Promise<void> {
  const now = new Date().toISOString();
  const ins = await admin.from("user_behavior_state").insert({ user_id: userId, key: ledgerKey(approvalId), value, updated_at: now });
  if (!ins.error) return;
  if (!(ins.error.code === "23505" || /duplicate key|unique constraint/i.test(ins.error.message ?? ""))) throw new Error(ins.error.message ?? "Could not save the approval record");
  const upd = await admin.from("user_behavior_state").update({ value, updated_at: now }).eq("user_id", userId).eq("key", ledgerKey(approvalId));
  if (upd.error) throw new Error(upd.error.message ?? "Could not save the approval record");
}
