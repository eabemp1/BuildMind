import { NextResponse } from "next/server";
import { z } from "zod";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { EVIDENCE_DRAFT_KIND, saveEvidenceDraft, type EvidenceSaveReceipt } from "@/lib/work/evidenceDraft";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ReceiptQuery = z.object({
  workId: z.string().uuid(), projectId: z.string().uuid(), experimentId: z.string().uuid(), evidenceId: z.string().uuid(),
});

export async function GET(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!hasAdminEnv()) return NextResponse.json({ ok: false }, { status: 503 });
  const params = ReceiptQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!params.success) return NextResponse.json({ ok: false }, { status: 400 });
  const { workId, projectId, experimentId, evidenceId } = params.data;
  try {
    const db = createAdminClient();
    const owned = await db.from("customer_experiments").select("id")
      .eq("id", experimentId).eq("project_id", projectId).eq("user_id", user.userId).maybeSingle();
    if (owned.error) throw owned.error;
    if (owned.data) {
      const prior = await db.from("work_items").select("id,inputs")
        .eq("id", workId).eq("user_id", user.userId).eq("project_id", projectId)
        .eq("kind", EVIDENCE_DRAFT_KIND).maybeSingle();
      if (prior.error) throw prior.error;
      if (prior.data?.id === workId && prior.data.inputs?.experimentId === experimentId && prior.data.inputs?.evidenceId === evidenceId) return NextResponse.json({ ok: true, workHref: `/work?item=${workId}` },
        { headers: { "Cache-Control": "private, no-store" } });
    }
    return NextResponse.json({ ok: false, code: "receipt_not_found" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false, error: "Sign in to save this draft." }, { status: 401 });
  if (!hasAdminEnv()) return NextResponse.json({ ok: false, error: "Draft saving is unavailable." }, { status: 503 });
  const body: unknown = await request.json().catch(() => null);
  const db = createAdminClient();
  const result = await saveEvidenceDraft(user.userId, body, {
    async evidence(user, project, experiment, id) {
      // The read is only for hashing what was displayed in the browser. Never use it to authorize insertion.
      const { data: owned, error: scopeError } = await db.from("customer_experiments").select("id")
        .eq("id", experiment).eq("project_id", project).eq("user_id", user).maybeSingle();
      if (scopeError) throw scopeError;
      if (!owned) return null;
      const r = await db.from("experiment_evidence").select("kind,status,synthetic,source_date,note,source")
        .eq("user_id", user).eq("experiment_id", experiment).eq("id", id).maybeSingle();
      if (r.error) throw r.error;
      return r.data;
    },
    async commit(user, input, reviewed) {
      const r = await db.rpc("save_work_from_evidence_atomic", {
        p_user: user, p_project: input.projectId, p_experiment: input.experimentId, p_evidence: input.evidenceId,
        p_work: input.workId, p_approved: input.approved, p_revision: input.evidenceRevision,
        p_action: input.action, p_measure: input.measure, p_reviewed: reviewed,
      });
      // Missing migration and malformed RPC results fail closed. There is no direct-insert fallback.
      if (r.error || typeof r.data !== "string") throw new Error("Draft save was not confirmed.");
      return r.data as EvidenceSaveReceipt;
    },
  });
  if ("workHref" in result) return NextResponse.json({ ok: true, id: result.id, workHref: result.workHref }, { status: result.status });
  const errors = {
    400: "Explicitly approve one action and what to record.",
    404: "Evidence not found in this project and experiment.",
    409: "That save ID names a different draft. Review and approve again.",
    412: "This evidence has changed. Reopen it before approving a new draft.",
    422: "Choose an actual observation or founder report, not a test or assumption.",
    503: "The draft could not be confirmed. Retry with the same save ID.",
  };
  return NextResponse.json({ ok: false, error: errors[result.status] }, { status: result.status });
}
