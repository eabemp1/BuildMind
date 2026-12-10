/**
 * POST /api/discovery/decide: records the founder's own decision about a recommendation.
 * Only an explicit "explore" with an approved check, an approval id and one of the founder's own projects puts a task on Today.
 *
 * Replacing: if Today already holds a DIFFERENT task for that local day (on any of the founder's projects), nothing is replaced
 * until the founder confirms THAT task. The confirmation is bound to the existing task's id, its revision, its project, the local
 * day, the project it would go to and the exact replacement text; if any of them differ now, the founder is asked again. Matching
 * wording is never enough (the id includes the project and day). A chosen Break test for the project is never replaced from here.
 *
 * One transaction: Today's task, the decision and the approval receipt are committed together by the database function
 * discovery_approve (supabase/migrations/20261205200000_discovery_approval.sql), or not at all. The same approval id sent again,
 * or at the same time, returns the stored receipt and writes nothing, so a retry can never touch a newer task or decision.
 * Exploring, narrowing, holding and dismissing change nothing else.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { discoveryGuard } from "@/lib/discovery/server";
import { actionIdFor, acceptDayKey, newActionInstance } from "@/lib/actionId";
import { resolveTodayAction } from "@/lib/server/actionPin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Confirm = z.object({
  taskId: z.string().max(80),
  revision: z.string().max(80),
  existingProjectId: z.string().uuid().nullable(),
  day: z.string().max(10),
  targetProjectId: z.string().uuid(),
  replacement: z.string().trim().max(300),
});
const Body = z.object({
  explorationId: z.string().uuid(),
  decision: z.enum(["explore", "narrow", "hold", "dismissed"]),
  /** The check the founder approved, in their words (they may have edited it). Required to put anything on Today. */
  approvedCheck: z.string().trim().min(8).max(300).optional(),
  projectId: z.string().uuid().optional(),
  /** One id per approval attempt; a retry carries the same one. Required to put anything on Today. */
  approvalId: z.string().uuid().optional(),
  /** Echo of the `existing` the founder was shown (see 409 needsConfirm). */
  confirmReplace: Confirm.optional(),
  dayKey: z.string().max(10).optional(),
});
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
/** Any failure after an approval was sent may have committed: never claim "nothing was changed". A retry with the same id and payload answers from the receipt. */
const UNCONFIRMED = "We couldn't confirm the save. Try again to check.";
const fail = (error: string, status = 500, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status });

export async function POST(request: Request) {
  const g = await discoveryGuard();
  if ("res" in g) return g.res;
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const b = p.data;
  const admin = createAdminClient();

  const { data: ex, error: exErr } = await admin.from("discovery_explorations").select("id").eq("id", b.explorationId).eq("user_id", g.userId).maybeSingle();
  if (exErr) return fail("Could not save. Try again.");
  if (!ex) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });

  if (!(b.decision === "explore" && b.approvedCheck && b.projectId)) {
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { decision: b.decision, decided_at: now, updated_at: now };
    if (b.decision === "explore") patch.chose_problem_at = now;
    const { error } = await admin.from("discovery_explorations").update(patch).eq("id", b.explorationId).eq("user_id", g.userId);
    if (error) return fail("Could not save. Try again.");
    return NextResponse.json({ ok: true, replacedTask: null });
  }

  // ── Approving a check: put it on Today for one project, in one transaction ───────────────────────────────────────
  const approvalId = b.approvalId;
  if (!approvalId) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const { data: project } = await admin.from("projects").select("id, title, startup_stage").eq("id", b.projectId).eq("user_id", g.userId).maybeSingle();
  if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });
  const day = acceptDayKey(b.dayKey);
  const projectId = project.id as string;
  const approved = norm(b.approvedCheck);
  const commit = async (args: { revision: string | null; cache: unknown; replaced: string | null }) => {
    const { data, error } = await admin.rpc("discovery_approve", {
      p_user: g.userId, p_exploration: b.explorationId, p_project: projectId, p_approval: approvalId, p_day: day, p_approved: approved,
      p_expected_revision: args.revision, p_cache: args.cache, p_replaced: args.replaced,
    });
    return error ? null : (data as { result: string; replaced?: string | null } | null);
  };
  const answer = (r: { result: string; replaced?: string | null } | null) => {
    if (!r) return fail(UNCONFIRMED, 500, { unconfirmed: true });
    if (r.result === "applied") return NextResponse.json({ ok: true, replacedTask: r.replaced ?? null });
    if (r.result === "already") return NextResponse.json({ ok: true, alreadyApplied: true, replacedTask: r.replaced ?? null });
    if (r.result === "mismatch") return fail("This approval id was used for a different check. Start again.", 409, { approvalMismatch: true });
    if (r.result === "not_found") return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: false, needsConfirm: true, error: "Today changed while you were deciding. Look at it again, then confirm." }, { status: 409 });
  };

  // An approval id that already has a receipt is answered from the receipt; Today is not looked at, so a retry of an older approval is inert.
  const { data: receipt, error: rcErr } = await admin.from("discovery_approvals").select("approval_id").eq("approval_id", approvalId).maybeSingle();
  if (rcErr) return fail(UNCONFIRMED, 500, { unconfirmed: true });
  if (receipt) return answer(await commit({ revision: null, cache: null, replaced: null }));

  const pinned = await resolveTodayAction(admin as never, g.userId, { projectId, dayKey: day });
  if (pinned?.actionId.startsWith("pin:"))
    return fail("Today is showing the Break test you chose for this project. Change that choice first; a Discovery check will not replace it.", 409, { pinned: true, existingTask: pinned.task });

  const { data: row, error: rowErr } = await admin.from("user_behavior_state").select("value, updated_at").eq("user_id", g.userId).eq("key", "today_action_cache").maybeSingle();
  if (rowErr) return fail(UNCONFIRMED, 500, { unconfirmed: true });
  const cur = (row as { value?: { date?: string; projectId?: string; data?: { action?: string } } } | null)?.value;
  const revision = ((row as { updated_at?: string | null } | null)?.updated_at as string | null | undefined) ?? null;
  const holds = cur && cur.date === day && cur.data?.action ? { task: cur.data.action, projectId: cur.projectId ?? null } : null;
  const sameTask = Boolean(holds && holds.projectId === projectId && norm(holds.task) === approved);
  const differs = Boolean(holds) && !sameTask;

  if (differs && holds) {
    const taskId = actionIdFor({ projectId: holds.projectId ?? "none", dayKey: day, task: holds.task });
    const c = b.confirmReplace;
    const bound = Boolean(c) && c!.taskId === taskId && c!.revision === (revision ?? "") && c!.existingProjectId === holds.projectId && c!.day === day && c!.targetProjectId === projectId && norm(c!.replacement) === approved;
    if (!bound) {
      let heldName: string | null = null;
      if (holds.projectId) { const { data: hp } = await admin.from("projects").select("title").eq("id", holds.projectId).eq("user_id", g.userId).maybeSingle(); heldName = (hp?.title as string | undefined) ?? null; }
      return NextResponse.json({ ok: false, needsConfirm: true, error: "Today already has a task. Confirm to replace it.", existingTask: holds.task, existingProjectId: holds.projectId, existingProjectName: heldName, targetProjectName: (project.title as string | null) ?? null,
        existing: { taskId, revision: revision ?? "", existingProjectId: holds.projectId, day, targetProjectId: projectId, replacement: b.approvedCheck } }, { status: 409 });
    }
  }
  const cache = sameTask ? null : {
    date: day, projectId, stage: (project.startup_stage as string) ?? "Idea", generatedAt: new Date().toISOString(), instance: newActionInstance(), source: "today-action", shown_count: 1,
    data: { action: b.approvedCheck, message: "", why: "You chose this check from your Discovery notes.", time: "", isAI: false },
  };
  return answer(await commit({ revision, cache, replaced: differs && holds ? holds.task : null }));
}
