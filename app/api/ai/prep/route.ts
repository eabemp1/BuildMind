/**
 * POST /api/ai/prep — prepare today's task.
 *
 * Detects what kind of work the task is and returns a first draft (messages, a
 * post, landing copy, an SEO brief, an investor update, a competitor brief, an
 * interview kit, a video script). One preparation per task per day is cached,
 * so reopening Today costs nothing. Nothing is sent or posted for the founder.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { gateAIUsage } from "@/app/api/ai/_usageGate";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { generatePrep, loadLearnRows } from "@/lib/prep/engine";
import { fallbackPrep } from "@/lib/prep/fallback";
import { PREP_META, prepKindFor, taskHash, type PrepKind, type Prepared } from "@/lib/prep/kinds";
import { learnedLessons, performance } from "@/lib/prep/learning";
import { draftKeyFor, ensureActionInstance, getActionInstance } from "@/lib/server/actionInstance";
import { acceptDayKey } from "@/lib/actionId";
import { resolveActionId, resolveTodayAction, draftIsTodays } from "@/lib/server/actionPin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // a second model attempt needs room

const Body = z.object({
  task: z.string().min(4).max(600),
  missionKind: z.string().max(40).nullable().optional(),
  projectId: z.string().uuid().nullable().optional(),
  firstStep: z.string().max(400).optional(),
  regenerate: z.boolean().optional(),
  /** Click order of this request (the same increasing number edits carry). A Redo is refused if a newer edit was saved first. */
  seq: z.number().int().positive().optional(),
  idea: z.string().max(1500).optional(),
  /** A saved draft chosen from search or the Library: open exactly this one, whatever day or kind the task text would suggest. */
  prepId: z.string().uuid().optional(),
  /** Set when the link named a project (Today to Work): a saved draft of any other project is refused, never shown under this one. */
  expectProject: z.string().uuid().optional(),
  /** The link came from Today's button (not Work history). The draft id is only honoured if it is still today's canonical action for this project and local day. */
  fromToday: z.boolean().optional(),
  /** With fromToday: the action instance Today showed when the link was built. Must still be the current one. */
  instance: z.string().max(80).optional(),
  /** The founder's local calendar day (YYYY-MM-DD). The draft is keyed to it, not to the server's UTC day. */
  dayKey: z.string().max(10).optional(),
});

type Row = { task_text?: string | null; task_hash?: string; project_id?: string | null; id: string; kind: PrepKind; payload: Prepared; chosen_variant: string | null; final_text: string | null; status: string; outcome: string | null; corrections: number; day?: string };

const ROW_COLS = "id,kind,payload,chosen_variant,final_text,status,outcome,corrections,day,task_hash,project_id,task_text";

/** The draft's stored save order, or null if it cannot be read (the save_seq migration is not applied). */
async function readSeq(admin: ReturnType<typeof createAdminClient>, userId: string, id: string): Promise<number | null> {
  const { data, error } = await admin.from("prepared_work").select("save_seq").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) return null;
  return Number((data as { save_seq?: number | null } | null)?.save_seq ?? 0);
}

/**
 * Writes a regenerated draft over an existing row under the SAME save-ordering guard edits use. The write applies only
 * if no edit newer than this Redo has been saved: with the Redo's click-order number, `save_seq < seq`; without one (an
 * older tab), only if the row is still at the order it had when this Redo started. A Redo that loses leaves the row
 * (and the founder's edit) exactly as it is. The guard lives in the UPDATE itself, so an edit that lands while the model
 * is still writing cannot be cleared when the model finishes. `guarded: false` means the migration is missing.
 */
async function guardedRedo(admin: ReturnType<typeof createAdminClient>, userId: string, id: string, patch: Record<string, unknown>, seq: number | undefined, baseline: number | null): Promise<{ result: "applied" | "superseded" | "failed"; guarded: boolean }> {
  let q = admin.from("prepared_work").update(seq ? { ...patch, save_seq: seq } : patch).eq("id", id).eq("user_id", userId);
  if (seq) q = q.lt("save_seq", seq);
  else if (baseline !== null) q = q.eq("save_seq", baseline);
  const { data, error } = await q.select("id");
  if (error && /save_seq/i.test(error.message ?? "")) {
    const { error: e2 } = await admin.from("prepared_work").update(patch).eq("id", id).eq("user_id", userId);
    return { result: e2 ? "failed" : "applied", guarded: false };
  }
  if (error) return { result: "failed", guarded: true };
  return { result: Array.isArray(data) && data.length > 0 ? "applied" : "superseded", guarded: Boolean(seq) || baseline !== null };
}

export async function POST(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const { task, missionKind, projectId, firstStep, regenerate, idea, expectProject, fromToday } = parsed.data;
  let prepId = parsed.data.prepId;
  const utcDay = new Date().toISOString().slice(0, 10);

  if (!hasAdminEnv()) return NextResponse.json({ ok: true, prep: null, reason: "unavailable" });
  const admin = createAdminClient();

  const day = acceptDayKey(parsed.data.dayKey);
  // Today's task for this project and local day, checked here. "Today's task" in Work is decided from this, never from wording.
  const todays = projectId ? await resolveTodayAction(admin, user.userId, { projectId, dayKey: day }) : null;
  const isTodays = (row: { task_hash?: string | null; project_id?: string | null; day?: string | null }) => Boolean(projectId) && draftIsTodays(row, todays, projectId as string, day);

  /** The stored draft as the page shows it, used when a Redo was refused or failed and the saved draft stands. */
  const standing = async (id: string, reason: string) => {
    const { data } = await admin.from("prepared_work").select(ROW_COLS).eq("id", id).eq("user_id", user.userId).maybeSingle();
    const c = data as Row | null;
    if (!c) return NextResponse.json({ ok: false, error: "That saved draft was not found.", reason: "prep_not_found" }, { status: 404 });
    return NextResponse.json({ ok: true, reason, prep: { id: c.id, matchesToday: isTodays(c), kind: c.kind, prepared: c.payload, chosenVariant: c.chosen_variant, finalText: c.final_text, status: c.status, outcome: c.outcome, corrections: c.corrections, day: c.day, cached: true, learned: [], performance: null } });
  };

  /** A Redo that could only produce a fallback keeps whatever draft is already saved, as it is. */
  const keepDraft = (c: Row) => NextResponse.json({ ok: true, reason: "redo_failed", prep: { id: c.id, matchesToday: isTodays(c), kind: c.kind, prepared: c.payload, chosenVariant: c.chosen_variant, finalText: c.final_text, status: c.status, outcome: c.outcome, corrections: c.corrections, day: c.day, cached: true, learned: [], performance: null } });

  // A draft picked by id keeps ITS kind. Guessing the kind again from the task text turned a saved interview kit
  // into three new outreach drafts (the task reads like outreach), and a draft from an earlier day was never found.
  let forced: PrepKind | null = null;
  if (prepId && fromToday && expectProject) {
    // A draft id from Today's button is only a hint. It must match the current canonical action, project and local day;
    // otherwise (the task was replaced after the link was built) it is ignored and today's own task is opened instead.
    // Opening from Work history sends no fromToday, so it still reopens exactly the draft picked.
    const { data: hint } = await admin.from("prepared_work").select("kind,day,task_hash,project_id").eq("id", prepId).eq("user_id", user.userId).maybeSingle();
    const h = hint as { kind: string; day: string; task_hash: string; project_id: string | null } | null;
    // "Current" is decided by the persisted action INSTANCE, never by wording: the link's instance must still be Today's, and the
    // draft's key must carry it. A draft saved before instances, or by wording alone, is not honoured from Today.
    const linkAid = await resolveActionId(admin, user.userId, { projectId: expectProject, dayKey: day, task });
    const linkPinned = linkAid.startsWith("pin:");
    const linkInstance = linkPinned ? null : await getActionInstance(admin, user.userId, { projectId: expectProject, dayKey: day, task });
    const current = Boolean(h) && h!.project_id === expectProject && h!.day === day && (linkPinned || (Boolean(linkInstance) && parsed.data.instance === linkInstance)) && h!.task_hash === draftKeyFor(linkAid, linkInstance, h!.kind);
    // Another project's draft is not "replaced": it falls through to the refusal below. Anything else that is not current is ignored.
    if (!current && !(h?.project_id && h.project_id !== expectProject)) prepId = undefined;
  }
  if (prepId) {
    const { data: row } = await admin.from("prepared_work").select("id,kind,payload,chosen_variant,final_text,status,outcome,corrections,day,task_hash,project_id,task_text").eq("id", prepId).eq("user_id", user.userId).maybeSingle();
    const r = row as Row | null;
    // A saved draft that is not this founder's (or does not exist) is an error. It must never fall through to
    // generating a new draft under whatever project happens to be active.
    if (!r) return NextResponse.json({ ok: false, error: "That saved draft was not found.", reason: "prep_not_found" }, { status: 404 });
    if (expectProject && r.project_id && r.project_id !== expectProject) return NextResponse.json({ ok: false, error: "That draft belongs to a different project, so it was not opened here.", reason: "prep_other_project" }, { status: 409 });
    forced = r.kind;
    if (!regenerate && r.payload) { // an ordinary open returns the saved draft as it is, including an edited starting structure
      const rows = PREP_META[r.kind].learns ? await loadLearnRows(admin, user.userId) : [];
      return NextResponse.json({ ok: true, prep: { id: r.id, matchesToday: isTodays(r), kind: r.kind, prepared: r.payload, chosenVariant: r.chosen_variant, finalText: r.final_text, status: r.status, outcome: r.outcome, corrections: r.corrections, day: r.day, cached: true, learned: PREP_META[r.kind].learns ? learnedLessons(rows, r.kind) : [], performance: PREP_META[r.kind].learns ? performance(rows, r.kind) : null } });
    }

    // Redo (or finishing a draft that was only a starting structure) of a SAVED draft happens in place, on that row.
    // Project, day, task words and key all come from the owned row, never from the active project or the request.
    // So opening project A's draft while B is open and tapping Redo regenerates A's draft and cannot touch B's.
    const rowProject = r.project_id ?? null;
    const taskText = (r.task_text ?? "").trim();
    if (!taskText || !r.day) return NextResponse.json({ ok: false, error: "This saved draft cannot be redone in place. Nothing was changed.", reason: "redo_unsafe" }, { status: 409 });
    if (rowProject) {
      const { data: owned } = await admin.from("projects").select("id").eq("id", rowProject).eq("user_id", user.userId).maybeSingle();
      if (!owned) return NextResponse.json({ ok: false, error: "This draft belongs to a project that is no longer available, so it cannot be redone. Nothing was changed.", reason: "redo_unsafe" }, { status: 409 });
    }
    const blockedInPlace = await gateAIUsage(user.userId, "core");
    if (blockedInPlace) return blockedInPlace;
    // The draft's save order as of NOW. An edit saved while the model writes moves it, and then this Redo is refused.
    const baselineInPlace = await readSeq(admin, user.userId, r.id);
    const gen = await generatePrep(admin, user.userId, { task: taskText, missionKind, projectId: rowProject, firstStep, idea, kind: r.kind }).catch(() => null);
    const made = gen ?? { kind: r.kind, platform: "other", prepared: fallbackPrep(r.kind, taskText, firstStep) };
    // A Redo that fails must not replace a good draft with a starting structure. Keep what was there and say so.
    if (made.prepared.degraded && r.payload) {
      return NextResponse.json({ ok: true, reason: "redo_failed", prep: { id: r.id, matchesToday: isTodays(r), kind: r.kind, prepared: r.payload, chosenVariant: r.chosen_variant, finalText: r.final_text, status: r.status, outcome: r.outcome, corrections: r.corrections, day: r.day, cached: true, learned: [], performance: null } });
    }
    const redo = await guardedRedo(admin, user.userId, r.id, {
      payload: made.prepared, platform: made.platform, chosen_variant: null, final_text: null, edit_ratio: null, status: "prepared", outcome: null, outcome_at: null, corrections: 0, updated_at: new Date().toISOString(),
    }, parsed.data.seq, baselineInPlace);
    if (redo.result === "failed") return NextResponse.json({ ok: false, error: "Could not save the new version. Your earlier draft is unchanged. Try again.", reason: "redo_unsafe" }, { status: 500 });
    // A newer edit was saved while this was being redone: the edit stands and the Redo is dropped.
    if (redo.result === "superseded") return standing(r.id, "redo_superseded");
    const learnRows = PREP_META[r.kind].learns ? await loadLearnRows(admin, user.userId) : [];
    const i = (r.task_hash ?? "").lastIndexOf("|");
    return NextResponse.json({ ok: true, prep: { actionId: i > 0 ? (r.task_hash as string).slice(0, i).split("~")[0] : null, matchesToday: isTodays(r), id: r.id, day: r.day, kind: r.kind, prepared: made.prepared, chosenVariant: null, finalText: null, status: "prepared", outcome: null, corrections: 0, cached: false, learned: PREP_META[r.kind].learns ? learnedLessons(learnRows, r.kind) : [], performance: PREP_META[r.kind].learns ? performance(learnRows, r.kind) : null, guarded: redo.guarded } });
  }

  const kind = forced ?? prepKindFor(task, missionKind);
  if (!kind) return NextResponse.json({ ok: true, prep: null, reason: "no_task" });
  // The saved action ID (project + the founder's local day + the task, or the chosen Break test's own id) is the
  // database key. Two projects with the same wording and kind get different rows. Kind stays in the key so the same
  // task can still have, say, a post and an action plan.
  const actionId = await resolveActionId(admin, user.userId, { projectId: projectId ?? "no-project", dayKey: day, task });
  // Today's action has its own persisted instance, and its draft is saved under it, so a replaced task with identical wording gets
  // its own draft and never the earlier one. From Today an action saved before instances is stamped now (never matched by wording).
  const pinned = actionId.startsWith("pin:");
  const instance = pinned || !projectId ? null : fromToday ? await ensureActionInstance(admin, user.userId, { projectId, dayKey: day, task }) : await getActionInstance(admin, user.userId, { projectId, dayKey: day, task });
  if (fromToday && !pinned && projectId && !instance) return NextResponse.json({ ok: true, prep: null, reason: "action_changed" });
  const hash = draftKeyFor(actionId, instance, kind);

  const summary = async () => {
    if (!PREP_META[kind].learns) return { learned: [] as string[], performance: null };
    const rows = await loadLearnRows(admin, user.userId);
    return { learned: learnedLessons(rows, kind), performance: performance(rows, kind) };
  };

  try {
    if (!regenerate) {
      const { data: hit, error: hitError } = await admin.from("prepared_work").select("id,kind,payload,chosen_variant,final_text,status,outcome,corrections,day,task_hash,project_id").eq("user_id", user.userId).eq("day", day).eq("task_hash", hash).maybeSingle();
      if (hitError) throw new Error(hitError.message);
      // A draft saved before ids were project-scoped is still served, but only for the project it was saved under.
      let found = hit as Row | null;
      if (!found && projectId && !fromToday && !instance) {
        const { data: old } = await admin.from("prepared_work").select("id,kind,payload,chosen_variant,final_text,status,outcome,corrections,day,task_hash,project_id").eq("user_id", user.userId).eq("project_id", projectId).in("day", [day, utcDay]).eq("task_hash", taskHash(task, kind)).maybeSingle();
        found = (old as Row | null) ?? null;
      }
      // Any saved draft is served as it is, including a starting structure the founder has since edited. Only an explicit Redo replaces it.
      if (found) {
        const r = found;
        return NextResponse.json({ ok: true, prep: { actionId, matchesToday: isTodays(r), id: r.id, kind: r.kind, prepared: r.payload, chosenVariant: r.chosen_variant, finalText: r.final_text, status: r.status, outcome: r.outcome, corrections: r.corrections, day: r.day, cached: true, ...(await summary()) } });
      }
    }
  } catch (e) {
    const detail = e instanceof Error ? e.message.slice(0, 160) : "";
    // The table is missing (migration not run). Still prepare and show the work, unsaved.
    const unsaved = await generatePrep(admin, user.userId, { task, missionKind, projectId, firstStep, idea, kind: forced ?? undefined }).catch(() => null);
    const prepared = unsaved?.prepared ?? fallbackPrep(kind, task, firstStep);
    return NextResponse.json({ ok: true, reason: "setup", detail, prep: { id: null, kind, prepared, chosenVariant: null, finalText: null, status: "prepared", outcome: null, corrections: 0, cached: false, learned: [], performance: null } });
  }

  const blocked = await gateAIUsage(user.userId, "core");
  if (blocked) return blocked;

  // Redo from Today (no saved draft id): note the existing draft and its save order before the model starts.
  let baseline: number | null = 0;
  if (regenerate) {
    const { data: ex } = await admin.from("prepared_work").select("id").eq("user_id", user.userId).eq("day", day).eq("task_hash", hash).maybeSingle();
    baseline = ex ? await readSeq(admin, user.userId, (ex as { id: string }).id) : 0;
  }

  const generated = await generatePrep(admin, user.userId, { task, missionKind, projectId, firstStep, idea, kind: forced ?? undefined }).catch(() => null);
  // Never return nothing: if generation failed, the founder still gets a starting structure from their own task.
  const result = generated ?? { kind, platform: "other", prepared: fallbackPrep(kind, task, firstStep) };

  // A Redo that fails must not replace a good draft with a starting structure. Keep what was there and say so.
  if (regenerate && result.prepared.degraded) {
    const { data: prev } = await admin.from("prepared_work").select("id,kind,payload,chosen_variant,final_text,status,outcome,corrections,day,task_hash,project_id").eq("user_id", user.userId).eq("day", day).eq("task_hash", hash).maybeSingle();
    const p = prev as Row | null;
    if (p) {
      return NextResponse.json({ ok: true, reason: "redo_failed", prep: { id: p.id, matchesToday: isTodays(p), kind: p.kind, prepared: p.payload, chosenVariant: p.chosen_variant, finalText: p.final_text, status: p.status, outcome: p.outcome, corrections: p.corrections, day: p.day, cached: true, learned: [], performance: null } });
    }
  }

  if (regenerate) {
    // Re-find the draft now: an edit may have been saved, or the row created, while the model was writing.
    const { data: cur } = await admin.from("prepared_work").select(ROW_COLS).eq("user_id", user.userId).eq("day", day).eq("task_hash", hash).maybeSingle();
    if (cur && result.prepared.degraded) return keepDraft(cur as Row); // a fallback never replaces a draft that appeared meanwhile
    if (cur) {
      const id = (cur as { id: string }).id;
      const redo = await guardedRedo(admin, user.userId, id, {
        project_id: projectId ?? null, task_text: task.slice(0, 600), kind: result.kind, platform: result.platform, payload: result.prepared,
        chosen_variant: null, final_text: null, edit_ratio: null, status: "prepared", outcome: null, outcome_at: null, corrections: 0, updated_at: new Date().toISOString(),
      }, parsed.data.seq, baseline);
      if (redo.result === "failed") return NextResponse.json({ ok: false, error: "Could not save the new version. Your earlier draft is unchanged. Try again.", reason: "redo_unsafe" }, { status: 500 });
      if (redo.result === "superseded") return standing(id, "redo_superseded");
      return NextResponse.json({ ok: true, prep: { actionId, matchesToday: isTodays({ task_hash: hash, project_id: projectId ?? null, day }), id, day, kind: result.kind, prepared: result.prepared, chosenVariant: null, finalText: null, status: "prepared", outcome: null, corrections: 0, cached: false, guarded: redo.guarded, ...(await summary()) } });
    }
  }

  // First-time creation is insert-only. Another request may have created (and the founder edited) this draft while the
  // model was writing; an upsert here would overwrite that edit, so a key conflict never writes over the row.
  const fresh = {
    user_id: user.userId, project_id: projectId ?? null, day, task_hash: hash, task_text: task.slice(0, 600),
    kind: result.kind, platform: result.platform, payload: result.prepared,
    chosen_variant: null, final_text: null, edit_ratio: null, status: "prepared", outcome: null, outcome_at: null, corrections: 0, updated_at: new Date().toISOString(),
  };
  let { data: saved, error } = await admin.from("prepared_work").insert(fresh).select("id").single();
  if (error && (error as { code?: string }).code === "23505" || (error && /duplicate key|unique constraint/i.test(error.message ?? ""))) {
    const { data: cur } = await admin.from("prepared_work").select(ROW_COLS).eq("user_id", user.userId).eq("day", day).eq("task_hash", hash).maybeSingle();
    const c = cur as Row | null;
    if (c) {
      // An ordinary open serves the row that won, as it is. Only an explicit Redo replaces it, through the save-order guard
      // (baseline 0 = "no edit yet"), and a Redo that could only produce a fallback keeps whatever already won the insert.
      if (regenerate) {
        if (result.prepared.degraded) return keepDraft(c);
        const redo = await guardedRedo(admin, user.userId, c.id, {
          project_id: projectId ?? null, task_text: task.slice(0, 600), kind: result.kind, platform: result.platform, payload: result.prepared,
          chosen_variant: null, final_text: null, edit_ratio: null, status: "prepared", outcome: null, outcome_at: null, corrections: 0, updated_at: new Date().toISOString(),
        }, parsed.data.seq, baseline);
        if (redo.result === "failed") return NextResponse.json({ ok: false, error: "Could not save the new version. Your earlier draft is unchanged. Try again.", reason: "redo_unsafe" }, { status: 500 });
        if (redo.result === "superseded") return standing(c.id, "redo_superseded");
        return NextResponse.json({ ok: true, prep: { actionId, matchesToday: isTodays({ task_hash: hash, project_id: projectId ?? null, day }), id: c.id, day, kind: result.kind, prepared: result.prepared, chosenVariant: null, finalText: null, status: "prepared", outcome: null, corrections: 0, cached: false, guarded: redo.guarded, ...(await summary()) } });
      }
      return NextResponse.json({ ok: true, prep: { actionId, matchesToday: isTodays(c), id: c.id, kind: c.kind, prepared: c.payload, chosenVariant: c.chosen_variant, finalText: c.final_text, status: c.status, outcome: c.outcome, corrections: c.corrections, day: c.day, cached: true, ...(await summary()) } });
    }
    ({ data: saved, error } = await admin.from("prepared_work").insert(fresh).select("id").single()); // the row vanished between the two calls: one retry
  }
  if (error || !saved) return NextResponse.json({ ok: true, reason: "setup", detail: (error?.message ?? "").slice(0, 160), prep: { id: null, kind: result.kind, prepared: result.prepared, chosenVariant: null, finalText: null, status: "prepared", outcome: null, corrections: 0, cached: false, learned: [], performance: null } });

  return NextResponse.json({ ok: true, prep: { actionId, matchesToday: isTodays({ task_hash: hash, project_id: projectId ?? null, day }), id: saved.id as string, day, kind: result.kind, prepared: result.prepared, chosenVariant: null, finalText: null, status: "prepared", outcome: null, corrections: 0, cached: false, ...(await summary()) } });
}
