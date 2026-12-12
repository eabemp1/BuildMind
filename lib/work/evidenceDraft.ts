import { z } from "zod";
import { evidenceRevision, type ReviewedEvidence } from "./evidenceRevision";

export const EVIDENCE_DRAFT_KIND = "evidence_test";
const Request = z.object({
  workId: z.string().uuid(),
  projectId: z.string().uuid(),
  experimentId: z.string().uuid(),
  evidenceId: z.string().uuid(),
  evidenceRevision: z.string().regex(/^[0-9a-f]{64}$/),
  approved: z.literal(true),
  action: z.string().trim().min(8).max(300),
  measure: z.string().trim().min(5).max(300),
}).strict();

type Input = z.infer<typeof Request>;
type Evidence = ReviewedEvidence & { synthetic: boolean | null };
export type EvidenceSaveReceipt = "invalid" | "not_found" | "ineligible" | "changed" | "conflict" | "created" | "replayed";
export type EvidenceDraftStore = {
  evidence: (user: string, project: string, experiment: string, id: string) => Promise<Evidence | null>;
  commit: (user: string, input: Input, reviewed: ReviewedEvidence | null) => Promise<EvidenceSaveReceipt>;
};
type SaveResult =
  | { status: 200 | 201; id: string; workHref: string }
  | { status: 400 | 404 | 409 | 412 | 422 | 503 };

const rejection = { invalid: 400, not_found: 404, conflict: 409, changed: 412, ineligible: 422 } as const;

/** Explicit approval produces only a private draft. The RPC is the sole write and rechecks live scope and evidence. */
export async function saveEvidenceDraft(user: string, body: unknown, db: EvidenceDraftStore): Promise<SaveResult> {
  const parsed = Request.safeParse(body);
  if (!parsed.success) return { status: 400 };
  const b = parsed.data;
  try {
    const source = await db.evidence(user, b.projectId, b.experimentId, b.evidenceId);
    let reviewed: ReviewedEvidence | null = null;
    if (source && await evidenceRevision(source) === b.evidenceRevision) {
      reviewed = { kind: source.kind, status: source.status, note: source.note, source: source.source ?? "", source_date: source.source_date };
    }
    // Null refuses a fresh draft when the source changed or disappeared. The RPC may still replay a prior
    // successfully committed exact request without reading or resurrecting deleted source.
    const receipt = await db.commit(user, b, reviewed);
    if (receipt === "created" || receipt === "replayed") {
      return { status: receipt === "created" ? 201 : 200, id: b.workId, workHref: `/work?item=${b.workId}` };
    }
    return Object.hasOwn(rejection, receipt) ? { status: rejection[receipt] } : { status: 503 };
  } catch {
    return { status: 503 };
  }
}
