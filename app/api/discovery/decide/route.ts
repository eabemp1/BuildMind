/**
 * POST /api/discovery/decide: records the founder's own decision about a recommendation.
 * Only an explicit "explore" with an approved check and one of the founder's own projects puts a task on Today.
 * If Today already holds a DIFFERENT task for that day (on any of the founder's projects), nothing is replaced until the
 * founder confirms the exact task they saw (`confirmReplaceOf`): if it changed since, they are asked again. A chosen Break
 * test for the project is never replaced from here. The write itself is conditional, so a task saved a moment ago is not lost.
 * Exploring, narrowing, holding and dismissing change nothing else.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { discoveryGuard } from "@/lib/discovery/server";
import { writeTodayActionCacheIfUnchanged } from "@/lib/todayActionCache";
import { acceptDayKey } from "@/lib/actionId";
import { resolveTodayAction } from "@/lib/server/actionPin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  explorationId: z.string().uuid(),
  decision: z.enum(["explore", "narrow", "hold", "dismissed"]),
  /** The check the founder approved, in their words (they may have edited it). Required to put anything on Today. */
  approvedCheck: z.string().trim().min(8).max(300).optional(),
  projectId: z.string().uuid().optional(),
  /** The exact task text the founder saw and agreed to replace. A different current task needs a fresh confirmation. */
  confirmReplaceOf: z.string().trim().max(300).optional(),
  dayKey: z.string().max(10).optional(),
});
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export async function POST(request: Request) {
  const g = await discoveryGuard();
  if ("res" in g) return g.res;
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const b = p.data;
  const admin = createAdminClient();

  const { data: ex, error: exErr } = await admin.from("discovery_explorations").select("id").eq("id", b.explorationId).eq("user_id", g.userId).maybeSingle();
  if (exErr) return NextResponse.json({ ok: false, error: "Could not save. Try again." }, { status: 500 });
  if (!ex) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { decision: b.decision, decided_at: now, updated_at: now };
  let replaced: string | null = null;

  if (b.decision === "explore" && b.approvedCheck && b.projectId) {
    const { data: project } = await admin.from("projects").select("id, title, startup_stage").eq("id", b.projectId).eq("user_id", g.userId).maybeSingle();
    if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });
    const day = acceptDayKey(b.dayKey);
    const pinned = await resolveTodayAction(admin as never, g.userId, { projectId: project.id as string, dayKey: day });
    if (pinned?.actionId.startsWith("pin:"))
      return NextResponse.json({ ok: false, pinned: true, existingTask: pinned.task, error: "Today is showing the Break test you chose for this project. Change that choice first; a Discovery check will not replace it." }, { status: 409 });

    let wrote = false;
    let changed = true;
    for (let attempt = 0; attempt < 3 && !wrote; attempt++) {
      const { data: row } = await admin.from("user_behavior_state").select("value, updated_at").eq("user_id", g.userId).eq("key", "today_action_cache").maybeSingle();
      const cur = row?.value as { date?: string; projectId?: string; data?: { action?: string } } | null;
      const holds = cur && cur.date === day && cur.data?.action ? { task: cur.data.action, projectId: cur.projectId ?? null } : null;
      const differs = holds && norm(holds.task) !== norm(b.approvedCheck);
      if (differs && norm(b.confirmReplaceOf ?? "") !== norm(holds.task)) {
        let heldName: string | null = null;
        if (holds.projectId) {
          const { data: hp } = await admin.from("projects").select("title").eq("id", holds.projectId).eq("user_id", g.userId).maybeSingle();
          heldName = (hp?.title as string | undefined) ?? null;
        }
        return NextResponse.json({ ok: false, needsConfirm: true, existingTask: holds.task, existingProjectId: holds.projectId, existingProjectName: heldName, targetProjectName: (project.title as string | null) ?? null, error: "Today already has a task. Confirm to replace it." }, { status: 409 });
      }
      replaced = differs ? holds.task : null;
      changed = !holds || Boolean(differs);
      wrote = await writeTodayActionCacheIfUnchanged(admin as never, g.userId, {
        date: day, projectId: project.id as string, stage: (project.startup_stage as string) ?? "Idea", generatedAt: now, source: "today-action",
        data: { action: b.approvedCheck, message: "", why: "You chose this check from your Discovery notes.", time: "", isAI: false } as never,
      }, row ? ((row.updated_at as string | null) ?? null) : undefined);
      if (!wrote) replaced = null; // something wrote Today in the meantime: look again and, if it differs, ask again
    }
    if (!wrote) return NextResponse.json({ ok: false, needsConfirm: true, error: "Today changed while you were deciding. Look at it again, then confirm." }, { status: 409 });
    patch.project_id = project.id;
    patch.chose_problem_at = now;
    patch.changed_next_step = changed;
  } else if (b.decision === "explore") {
    patch.chose_problem_at = now;
  }

  const { error } = await admin.from("discovery_explorations").update(patch).eq("id", b.explorationId).eq("user_id", g.userId);
  if (error) return NextResponse.json({ ok: false, error: "Could not save. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true, replacedTask: replaced });
}
