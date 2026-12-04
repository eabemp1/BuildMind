/**
 * POST /api/discovery/decide: records the founder's own decision about a recommendation.
 * Only an explicit "explore" with an approved check and one of the founder's own projects creates or replaces
 * that project's Today task. If a different task is already there, the founder must confirm replacing it.
 * Exploring, narrowing, holding and dismissing change nothing else.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { discoveryGuard } from "@/lib/discovery/server";
import { upsertTodayActionCache } from "@/lib/todayActionCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  explorationId: z.string().uuid(),
  decision: z.enum(["explore", "narrow", "hold", "dismissed"]),
  /** The check the founder approved, in their words (they may have edited it). Required to put anything on Today. */
  approvedCheck: z.string().trim().min(8).max(300).optional(),
  projectId: z.string().uuid().optional(),
  confirmReplace: z.boolean().optional(),
  dayKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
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
    const { data: project } = await admin.from("projects").select("id, startup_stage").eq("id", b.projectId).eq("user_id", g.userId).maybeSingle();
    if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });
    const day = b.dayKey ?? now.slice(0, 10);
    const { data: row } = await admin.from("user_behavior_state").select("value").eq("user_id", g.userId).eq("key", "today_action_cache").maybeSingle();
    const cur = row?.value as { date?: string; projectId?: string; data?: { action?: string } } | null;
    const existing = cur && cur.projectId === project.id && cur.date === day ? cur.data?.action ?? null : null;
    if (existing && norm(existing) !== norm(b.approvedCheck) && !b.confirmReplace)
      return NextResponse.json({ ok: false, needsConfirm: true, existingTask: existing, error: "Today already has a task for this project. Confirm to replace it." }, { status: 409 });
    replaced = existing && norm(existing) !== norm(b.approvedCheck) ? existing : null;
    await upsertTodayActionCache(admin as never, g.userId, {
      date: day, projectId: project.id, stage: (project.startup_stage as string) ?? "Idea", generatedAt: now, source: "today-action",
      data: { action: b.approvedCheck, message: "", why: "You chose this check from your Discovery notes.", time: "", isAI: false } as never,
    });
    patch.project_id = project.id;
    patch.chose_problem_at = now;
    patch.changed_next_step = Boolean(replaced) || !existing;
  } else if (b.decision === "explore") {
    patch.chose_problem_at = now;
  }

  const { error } = await admin.from("discovery_explorations").update(patch).eq("id", b.explorationId).eq("user_id", g.userId);
  if (error) return NextResponse.json({ ok: false, error: "Could not save. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true, replacedTask: replaced });
}
