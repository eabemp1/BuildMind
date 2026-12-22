/**
 * Persist an explicit alternative as a separate Today action. The original FI
 * decision and learning row describe what was rejected, not the replacement.
 */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { newActionInstance } from "@/lib/actionId";
import type { TodayActionCache, TodayActionData } from "@/lib/todayActionCache";
import { resolveDayKey } from "@/lib/dayKey";
import { isSwapMode, isSwapReason, swapProblems } from "@/lib/today/swap";
import { recordSwap } from "@/lib/today/swapStore";
import { kindOfTask } from "@/lib/todayMission";
import { resolveTodayAction } from "@/lib/server/actionPin";

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return NextResponse.json({ ok: false }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const projectId = typeof body?.projectId === "string" ? body.projectId : "";
  const day = resolveDayKey(body?.dayKey);
  const action = typeof body?.candidate?.action === "string" ? body.candidate.action.trim() : "";
  const sw = body?.swap ?? {};
  const rejected = typeof sw.rejected === "string" ? sw.rejected : "";
  if (!projectId || day !== body?.dayKey || !rejected || !action || action.length > 500) {
    return NextResponse.json({ ok: false, reason: "missing or invalid swap scope/action" }, { status: 400 });
  }

  const swapReason = isSwapReason(sw.reason) ? sw.reason : "no_motivation";
  const mode = isSwapMode(sw.mode) ? sw.mode : "alternative";
  const fromKind = kindOfTask(rejected);
  const issues = swapProblems(action, { rejected, reason: swapReason, mode, fromKind });
  if (issues.includes("easy_exit") || issues.includes("same_as_rejected")) {
    return NextResponse.json({ ok: false, reason: "swap_not_important_enough", issues }, { status: 422 });
  }

  const admin = createAdminClient();
  const { data: project, error: projectError } = await admin.from("projects").select("id")
    .eq("id", projectId).eq("user_id", user.id).maybeSingle();
  if (projectError) return NextResponse.json({ ok: false }, { status: 500 });
  if (!project) return NextResponse.json({ ok: false }, { status: 404 });

  const conflict = () => NextResponse.json({ ok: false, reason: "today_changed" }, { status: 409 });
  const currentAction = await resolveTodayAction(admin, user.id, { projectId, dayKey: day });
  if (currentAction?.actionId.startsWith("pin:")) return conflict();
  const { data: row, error: cacheError } = await admin.from("user_behavior_state")
    .select("value, updated_at").eq("user_id", user.id).eq("key", "today_action_cache").maybeSingle();
  if (cacheError) return NextResponse.json({ ok: false }, { status: 500 });
  const existing = row?.value as (Omit<TodayActionCache, "data"> & {
    data: TodayActionData & { pinId?: string; radarItemId?: string };
  }) | null | undefined;
  if (
    !existing || existing.projectId !== projectId || existing.date !== day ||
    existing.data?.action !== rejected || existing.data.pinId || existing.data.radarItemId ||
    (existing.instance ?? null) !== (body?.originalInstance ?? null)
  ) return conflict();

  // Only the founder's choice is authoritative here. In particular the
  // browser-supplied candidate id, scores, evidence, and rationale are not
  // persisted as decision evidence. The new action has no prediction/log IDs.
  const data: TodayActionData = {
    platform: existing.data.platform,
    target_user: existing.data.target_user,
    time: typeof sw.minutes === "number" && sw.minutes > 0 && sw.minutes <= 60 ? `${Math.round(sw.minutes)} min` : existing.data.time,
    action,
    message: action,
    why: "You chose this over the original recommendation.",
    isAI: true,
  };
  const observed = row?.updated_at ?? null;
  const stamp = new Date(Math.max(Date.now(), observed ? Date.parse(observed) + 1 : 0)).toISOString();
  const updatedCache: TodayActionCache = {
    date: day,
    projectId,
    stage: existing.stage,
    source: "today-action",
    generatedAt: stamp,
    instance: newActionInstance(),
    shown_count: 1,
    data,
  };

  let query = admin.from("user_behavior_state").update({ value: updatedCache, updated_at: stamp })
    .eq("user_id", user.id).eq("key", "today_action_cache");
  query = observed === null ? query.is("updated_at", null) : query.eq("updated_at", observed);
  const { data: updated, error: writeError } = await query.select("user_id");
  if (writeError) return NextResponse.json({ ok: false }, { status: 500 });
  if (!updated?.length) return conflict();

  void recordSwap(admin, {
    userId: user.id, projectId, rejected, rejectedKind: fromKind, reason: swapReason,
    mode, replacement: action, replacementKind: kindOfTask(action) ?? "alternative", guarded: false,
  });

  return NextResponse.json({ ok: true, swapped: false, cacheUpdated: true, cache: updatedCache });
}
