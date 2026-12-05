/**
 * POST /api/discovery/decide: records the founder's own decision about a recommendation.
 * Only an explicit "explore" with an approved check, an approval id and one of the founder's own projects puts a task on Today.
 *
 * Replacing: if Today already holds a DIFFERENT task for that local day (on any of the founder's projects), nothing is replaced
 * until the founder confirms THAT task. The confirmation is bound to the existing task's id, its revision, its project, the local
 * day, the project it would go to and the exact replacement text; if any of them differ now, the founder is asked again. Matching
 * wording is never enough (the id includes the project and day). A chosen Break test for the project is never replaced from here.
 *
 * Two writes, one approval: Today's task, then the decision. Each approval id has a ledger row (lib/discovery/approval.ts). If the
 * decision cannot be saved, the Today write is undone while it is still the current revision, and the response says plainly that
 * nothing was added; if even the undo fails, the response says the task IS on Today and a retry with the same approval id
 * finishes the record without writing Today again. A retry never duplicates the approval and never overwrites a newer task.
 * Exploring, narrowing, holding and dismissing change nothing else.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { discoveryGuard } from "@/lib/discovery/server";
import { restoreTodayActionCache, writeTodayActionCacheIfUnchanged } from "@/lib/todayActionCache";
import { actionIdFor, acceptDayKey } from "@/lib/actionId";
import { resolveTodayAction } from "@/lib/server/actionPin";
import { putLedger, readLedger, type Ledger } from "@/lib/discovery/approval";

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

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { decision: b.decision, decided_at: now, updated_at: now };
  const saveDecision = async () => {
    for (let i = 0; i < 3; i++) {
      const { error } = await admin.from("discovery_explorations").update(patch).eq("id", b.explorationId).eq("user_id", g.userId);
      if (!error) return true;
    }
    return false;
  };

  if (!(b.decision === "explore" && b.approvedCheck && b.projectId)) {
    if (b.decision === "explore") patch.chose_problem_at = now;
    if (!(await saveDecision())) return fail("Could not save. Try again.");
    return NextResponse.json({ ok: true, replacedTask: null });
  }

  // ── Approving a check: put it on Today for one project ──────────────────────────────────────────────────────────
  const approvalId = b.approvalId;
  if (!approvalId) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const { data: project } = await admin.from("projects").select("id, title, startup_stage").eq("id", b.projectId).eq("user_id", g.userId).maybeSingle();
  if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });
  const day = acceptDayKey(b.dayKey);
  const projectId = project.id as string;
  const approved = norm(b.approvedCheck);
  patch.project_id = projectId;
  patch.chose_problem_at = now;

  let ledger: Ledger | null;
  try { ledger = await readLedger(admin as never, g.userId, approvalId); } catch { return fail("Could not check an earlier attempt. Try again; nothing was added twice."); }
  if (ledger && (ledger.explorationId !== b.explorationId || ledger.projectId !== projectId || ledger.day !== day || ledger.approved !== approved))
    return fail("This approval id was used for a different check. Start again.", 409, { approvalMismatch: true });

  const readToday = async () => {
    const { data: row } = await admin.from("user_behavior_state").select("value, updated_at").eq("user_id", g.userId).eq("key", "today_action_cache").maybeSingle();
    return row as { value: { date?: string; projectId?: string; data?: { action?: string }; discoveryApproval?: string }; updated_at: string | null } | null;
  };
  const stillOnToday = async () => (await readToday())?.value?.discoveryApproval === approvalId;
  const finish = async (replaced: string | null, changed: boolean) => {
    patch.changed_next_step = changed;
    if (!(await saveDecision())) return null;
    await putLedger(admin as never, g.userId, approvalId, { ...(ledger as Ledger), state: "done", replaced }).catch(() => undefined); // the decision is saved; the ledger is only a retry shortcut
    return NextResponse.json({ ok: true, replacedTask: replaced, stillOnToday: await stillOnToday() });
  };

  // A retry of an approval that already got further than "started": never write Today again.
  if (ledger?.state === "done") return NextResponse.json({ ok: true, alreadyApplied: true, replacedTask: ledger.replaced, stillOnToday: await stillOnToday() });
  const todayRow0 = ledger?.state === "started" ? await readToday() : null;
  const ourWriteStands = ledger?.state === "started" && todayRow0?.value?.discoveryApproval === approvalId;
  if (ledger?.state === "today_written" || ourWriteStands) {
    if (ourWriteStands && ledger) ledger = { ...ledger, state: "today_written", todayStamp: todayRow0!.updated_at };
    const r = await finish(ledger!.replaced, true);
    return r ?? fail("Your task is on Today, but your decision could not be recorded. Try again to finish; it will not be added twice.", 503, { recoverable: true, todayChanged: true });
  }

  // Fresh attempt (or a retry whose earlier write never happened or was undone).
  const pinned = await resolveTodayAction(admin as never, g.userId, { projectId, dayKey: day });
  if (pinned?.actionId.startsWith("pin:"))
    return fail("Today is showing the Break test you chose for this project. Change that choice first; a Discovery check will not replace it.", 409, { pinned: true, existingTask: pinned.task });

  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await readToday();
    const cur = row?.value;
    const holds = cur && cur.date === day && cur.data?.action ? { task: cur.data.action, projectId: cur.projectId ?? null } : null;
    const sameTask = Boolean(holds && holds.projectId === projectId && norm(holds.task) === approved);
    const differs = Boolean(holds) && !sameTask;

    if (differs && holds) {
      const taskId = holds.projectId ? actionIdFor({ projectId: holds.projectId, dayKey: day, task: holds.task }) : actionIdFor({ projectId: "none", dayKey: day, task: holds.task });
      const revision = row?.updated_at ?? "";
      const c = b.confirmReplace;
      const bound = Boolean(c) && c!.taskId === taskId && c!.revision === revision && c!.existingProjectId === holds.projectId && c!.day === day && c!.targetProjectId === projectId && norm(c!.replacement) === approved;
      if (!bound) {
        let heldName: string | null = null;
        if (holds.projectId) { const { data: hp } = await admin.from("projects").select("title").eq("id", holds.projectId).eq("user_id", g.userId).maybeSingle(); heldName = (hp?.title as string | undefined) ?? null; }
        return NextResponse.json({ ok: false, needsConfirm: true, error: "Today already has a task. Confirm to replace it.", existingTask: holds.task, existingProjectId: holds.projectId, existingProjectName: heldName, targetProjectName: (project.title as string | null) ?? null,
          existing: { taskId, revision, existingProjectId: holds.projectId, day, targetProjectId: projectId, replacement: b.approvedCheck } }, { status: 409 });
      }
    }
    const replaced = differs && holds ? holds.task : null;
    const previous = row ? { value: row.value, updated_at: row.updated_at } : null;

    if (sameTask) { // Today already holds exactly this task for this project and day: nothing to write, nothing to undo.
      ledger = { explorationId: b.explorationId, projectId, day, approved, replaced: null, state: "today_written", todayStamp: null, previous };
      try { await putLedger(admin as never, g.userId, approvalId, ledger); } catch { return fail("Could not save. Nothing was added to Today. Try again."); }
      return (await finish(null, false)) ?? fail("Could not save your decision. Nothing was changed on Today. Try again.");
    }

    ledger = { explorationId: b.explorationId, projectId, day, approved, replaced, state: "started", todayStamp: null, previous };
    try { await putLedger(admin as never, g.userId, approvalId, ledger); } catch { return fail("Could not save. Nothing was added to Today. Try again."); }
    let stamp: string | null;
    try {
      stamp = await writeTodayActionCacheIfUnchanged(admin as never, g.userId, {
        date: day, projectId, stage: (project.startup_stage as string) ?? "Idea", generatedAt: now, source: "today-action", discoveryApproval: approvalId,
        data: { action: b.approvedCheck, message: "", why: "You chose this check from your Discovery notes.", time: "", isAI: false } as never,
      }, row ? row.updated_at : undefined);
    } catch { return fail("Could not save. Nothing was added to Today. Try again."); }
    if (!stamp) continue; // something wrote Today in the meantime: look again and, if it differs, ask again

    ledger = { ...ledger, state: "today_written", todayStamp: stamp };
    const ledgerSaved = await putLedger(admin as never, g.userId, approvalId, ledger).then(() => true, () => false);
    const done = ledgerSaved ? await finish(replaced, true) : null;
    if (done) return done;

    // The decision (or the record of this approval) could not be saved. Undo Today if our write is still current.
    try {
      await restoreTodayActionCache(admin as never, g.userId, stamp, previous);
      await putLedger(admin as never, g.userId, approvalId, { ...ledger, state: "reverted" }).catch(() => undefined);
      return fail("Could not save your decision. Nothing was added to Today. Try again.", 500, { todayChanged: false });
    } catch {
      return fail("Your task is on Today, but your decision could not be recorded. Try again to finish; it will not be added twice.", 503, { recoverable: true, todayChanged: true });
    }
  }
  return NextResponse.json({ ok: false, needsConfirm: true, error: "Today changed while you were deciding. Look at it again, then confirm." }, { status: 409 });
}
