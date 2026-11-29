import { createHash } from "node:crypto";

/** One note per task per project, so the same plan shows it again after a reload and another project's plan does not. */
export function resultNoteKey(task: string, projectId: string | null | undefined): string {
  const h = createHash("sha1").update(task.trim().toLowerCase().replace(/\s+/g, " ")).digest("hex").slice(0, 16);
  return `result_note:${projectId ?? "none"}:${h}`;
}
