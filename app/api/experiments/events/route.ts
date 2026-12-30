/**
 * /api/experiments/events
 *   POST   { experimentId, who, kind, detail?, clientKey?, correctsId? }
 *            record something the founder confirms happened. The same clientKey twice records it once.
 *            With correctsId, this entry replaces an earlier one; the earlier one stays in the history.
 *   DELETE { id, clientKey? }   withdraw a mistaken entry. It is kept in the history, marked withdrawn, and no longer counted.
 * Entries made during a test run are saved but flagged synthetic and never counted.
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanId, cleanKey, parseEvent } from "@/lib/experiments";
import { projectSaysSimulated, TEST_MODE_KEY } from "@/lib/testMode";
import { EVENT_COLS } from "@/lib/experimentsServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const migrationNeeded = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42703" || e.code === "23514" || /column .* does not exist|check constraint|schema cache/i.test(e.message ?? ""));

// Explicit account Test Mode takes precedence. Otherwise only the experiment's own
// owned project can establish context; other projects must not influence this write.
async function eventTestMode(admin: ReturnType<typeof createAdminClient>, userId: string, projectId: unknown, allowProjectlessRoot = false): Promise<boolean | null> {
  try {
    const state = await admin.from("user_behavior_state").select("value").eq("user_id", userId).eq("key", TEST_MODE_KEY).maybeSingle();
    if (state.error) return null;
    if (state.data) {
      const value: unknown = state.data.value;
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const on = (value as { on?: unknown }).on;
      if (typeof on !== "boolean") return null;
      if (on) return true;
    }
    if (projectId === null && allowProjectlessRoot) {
      // With no project to infer from, a successful default/off state and zero owned
      // projects admit only a fresh event. It remains unbound to any project or Work.
      const owned = await admin.from("projects").select("id").eq("user_id", userId).limit(1);
      return !owned.error && Array.isArray(owned.data) && owned.data.length === 0 ? false : null;
    }
    if (typeof projectId !== "string" || !projectId) return null;
    const project = await admin.from("projects").select("name,description,problem").eq("user_id", userId).eq("id", projectId).maybeSingle();
    if (project.error || !project.data) return null;
    const { name, description, problem } = project.data;
    return projectSaysSimulated(`${name ?? ""} ${description ?? ""} ${problem ?? ""}`);
  } catch {
    return null;
  }
}

const contextUnavailable = () => NextResponse.json({ ok: false, error: "Could not verify this experiment's live or test context. Check that it belongs to a project, then retry." }, { status: 503 });

type EventIntent = {
  experiment_id: string;
  corrects_id: string | null;
  who: string;
  kind: string;
  detail: string;
};
const sameIntent = (prior: EventIntent, expected: EventIntent) =>
  prior.experiment_id === expected.experiment_id && prior.corrects_id === expected.corrects_id
  && prior.who === expected.who && prior.kind === expected.kind && prior.detail === expected.detail;

const retryConflict = () => NextResponse.json({ ok: false, error: "That save key was already used for a different entry. Reload and try again." }, { status: 409 });
const retryUnavailable = () => NextResponse.json({ ok: false, error: "Could not check whether the entry was already saved. Try again." }, { status: 503 });

// Replays may confirm only the same saved operation. They never reclassify it
// based on today's test context or return another experiment's event.
async function checkReplay(admin: ReturnType<typeof createAdminClient>, userId: string, key: string, expected: EventIntent, includeEvent: boolean) {
  const { data: prior, error } = await admin.from("experiment_events").select(EVENT_COLS).eq("user_id", userId).eq("client_key", key).maybeSingle();
  if (error) return retryUnavailable();
  if (!prior) return null;
  if (!sameIntent(prior, expected)) return retryConflict();
  return NextResponse.json(includeEvent ? { ok: true, event: prior, duplicate: true } : { ok: true, duplicate: true });
}

export async function POST(request: Request) {
  const u = await getRouteUser();
  if (!u) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const experimentId = cleanId(b.experimentId);
  if (!experimentId) return NextResponse.json({ ok: false, error: "experimentId required" }, { status: 400 });
  const p = parseEvent(b);
  if (!p.ok) return NextResponse.json({ ok: false, error: p.error }, { status: 400 });
  if (p.value.kind === "retracted") return NextResponse.json({ ok: false, error: "Use remove to withdraw an entry." }, { status: 400 });
  const clientKey = cleanKey(b.clientKey);
  if(clientKey?.startsWith("conv-v2-"))return NextResponse.json({ok:false,error:"Reserved tracker receipt key."},{status:400});
  const explicitFunnelKind = ["booked", "interview_completed", "refunded"].includes(p.value.kind);
  if (explicitFunnelKind && !clientKey) return NextResponse.json({ ok: false, error: "A stable save key is required for this result." }, { status: 400 });
  const correctsId = b.correctsId === undefined || b.correctsId === null ? null : cleanId(b.correctsId);
  if (b.correctsId && !correctsId) return NextResponse.json({ ok: false, error: "That entry id is not valid." }, { status: 400 });
  const admin = createAdminClient();
  const { data: exp, error: expError } = await admin.from("customer_experiments").select("id, project_id").eq("id", experimentId).eq("user_id", u.userId).maybeSingle();
  if (expError) return contextUnavailable();
  if (!exp) return NextResponse.json({ ok: false, error: "Experiment not found." }, { status: 404 });

  const intent = { experiment_id: experimentId, ...p.value, corrects_id: correctsId };
  if (clientKey) {
    const replay = await checkReplay(admin, u.userId, clientKey, intent, true);
    if (replay) return replay;
  }
  const synthetic = await eventTestMode(admin, u.userId, exp.project_id, !correctsId);
  if (synthetic === null) return contextUnavailable();
  let trackerIdentity:string|null=null;
  if (correctsId) {
    const { data: orig, error } = await admin.from("experiment_events").select("id, synthetic, work_item_id, conversation_person_id").eq("id", correctsId).eq("experiment_id", experimentId).eq("user_id", u.userId).maybeSingle();
    if (error) return NextResponse.json({ ok: false, error: "Could not check the entry to correct." }, { status: 503 });
    if (!orig) return NextResponse.json({ ok: false, error: "The entry to correct was not found." }, { status: 404 });
    trackerIdentity=(orig as unknown as {conversation_person_id?:string|null}).conversation_person_id??null;
    if (explicitFunnelKind && (orig as { work_item_id?: unknown }).work_item_id) return NextResponse.json({ ok: false, error: "Correct the linked result in its original Work item, or record this as a separate event." }, { status: 409 });
    if (((orig as unknown as { synthetic?: unknown }).synthetic === true) !== synthetic) return NextResponse.json({ ok: false, error: "A correction must stay in the same live or test context as the original entry." }, { status: 409 });
  }
  const { data, error } = await admin.from("experiment_events").insert({ ...intent, user_id: u.userId, client_key: clientKey, synthetic, ...(trackerIdentity?{conversation_person_id:trackerIdentity}:{}) }).select(EVENT_COLS).single();
  if (error && error.code === "23505") {
    // Lost a race with an identical retry, or that entry was already corrected.
    if (clientKey) {
      const replay = await checkReplay(admin, u.userId, clientKey, intent, true);
      if (replay) return replay;
    }
    return NextResponse.json({ ok: false, error: "That entry was already corrected. Reload to see the latest." }, { status: 409 });
  }
  if (migrationNeeded(error)) return NextResponse.json({ ok: false, setup: true, error: explicitFunnelKind ? "This result needs the experiment contact funnel migration. Try again after the database is prepared." : "Run 20261117000000_experiment_loop.sql in Supabase, then try again." }, { status: 503 });
  if (error || !data) return NextResponse.json({ ok: false, error: "Could not save that." }, { status: 503 });
  // Today uses a decided experiment's timestamp as the decision boundary.
  // A later customer event must not move it forward and hide that new evidence.
  await admin.from("customer_experiments").update({ updated_at: new Date().toISOString() })
    .eq("id", experimentId).eq("user_id", u.userId).eq("status", "running");
  return NextResponse.json({ ok: true, event: data });
}

export async function DELETE(request: Request) {
  const u = await getRouteUser();
  if (!u) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const id = cleanId(b.id);
  if (!id) return NextResponse.json({ ok: false, error: "id required" }, { status: 400 });
  const clientKey = cleanKey(b.clientKey);
  if(clientKey?.startsWith("conv-v2-"))return NextResponse.json({ok:false,error:"Reserved tracker receipt key."},{status:400});
  const admin = createAdminClient();
  const { data: orig, error: readError } = await admin.from("experiment_events").select("id, experiment_id, who, synthetic, conversation_person_id").eq("id", id).eq("user_id", u.userId).maybeSingle();
  if (readError) return NextResponse.json({ ok: false, error: "Could not check the entry to withdraw." }, { status: 503 });
  if (!orig) return NextResponse.json({ ok: false, error: "Not found." }, { status: 404 });
  const intent = { experiment_id: orig.experiment_id, who: orig.who, kind: "retracted", detail: "Withdrawn by the founder", corrects_id: id };
  if (clientKey) {
    const replay = await checkReplay(admin, u.userId, clientKey, intent, false);
    if (replay) return replay;
  }
  const synthetic = orig.synthetic === true;
  // A withdrawal of a recorded synthetic event inherits that label; it can never
  // become live, even outside Test Mode. A live withdrawal needs verified context.
  if (!synthetic) {
    const exp = await admin.from("customer_experiments").select("project_id").eq("id", orig.experiment_id).eq("user_id", u.userId).maybeSingle();
    if (exp.error || !exp.data) return contextUnavailable();
    const context = await eventTestMode(admin, u.userId, exp.data.project_id);
    if (context === null) return contextUnavailable();
    if (context) return NextResponse.json({ ok: false, error: "Cannot withdraw a live entry while in a test context." }, { status: 409 });
  }
  const { error } = await admin.from("experiment_events").insert({ ...intent, user_id: u.userId, client_key: clientKey, synthetic, ...((orig as unknown as {conversation_person_id?:string|null}).conversation_person_id?{conversation_person_id:(orig as unknown as {conversation_person_id:string}).conversation_person_id}:{}) });
  if (error && error.code === "23505") {
    if (clientKey) {
      const replay = await checkReplay(admin, u.userId, clientKey, intent, false);
      if (replay) return replay;
    }
    // A different key can race for the same target. An existing equivalent
    // withdrawal is harmless, but a correction is not a withdrawal.
    const { data: winner, error: lookupError } = await admin.from("experiment_events").select(EVENT_COLS)
      .eq("user_id", u.userId).eq("experiment_id", orig.experiment_id).eq("corrects_id", id).maybeSingle();
    if (lookupError) return retryUnavailable();
    if (winner && sameIntent(winner, intent) && winner.synthetic === synthetic) {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    return NextResponse.json({ ok: false, error: "That entry was already corrected. Reload to see the latest." }, { status: 409 });
  }
  if (migrationNeeded(error)) return NextResponse.json({ ok: false, setup: true, error: "Run 20261117000000_experiment_loop.sql in Supabase, then try again." }, { status: 503 });
  if (error) return NextResponse.json({ ok: false, error: "Could not remove that." }, { status: 503 });
  return NextResponse.json({ ok: true });
}
