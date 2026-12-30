/**
 * POST /api/work/generate — prepare one piece of work from the Work catalogue.
 * Body: { kind, inputs, projectId?, regenerateId? }. Returns the saved item. Nothing is sent or posted.
 */
import { withJobCost, setJobUser } from "@/lib/server/jobCost";
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { gateAIUsage } from "@/app/api/ai/_usageGate";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateWork } from "@/lib/work/engine";
import { SPEC_BY_ID } from "@/lib/work/registry";
import { getEffectivePlan } from "@/lib/server/plan";
import { documentReservation,reserveDocument,finishDocument,releaseDocument } from "@/lib/work/documentReservation";
import { docAccess } from "@/lib/work/access";
import { cleanInputs } from "@/lib/work/shape";
import { loadVoice, loadFounderName } from "@/lib/server/voice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function postInner(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  setJobUser(user.userId);
  const body = (await request.json().catch(() => ({}))) as { kind?: string; inputs?: unknown; projectId?: string | null; regenerateId?: string | null; expectedUpdatedAt?: string | null };
  const spec = body.kind ? SPEC_BY_ID[body.kind] : undefined;
  if (!spec) return NextResponse.json({ ok: false, error: "Unknown kind of work." }, { status: 400 });
  const { values, error } = cleanInputs(spec, body.inputs);
  if (error) return NextResponse.json({ ok: false, error }, { status: 400 });
  if (!hasAdminEnv()) return NextResponse.json({ ok: false, error: "Preparing work is unavailable right now." }, { status: 503 });

  // Explicit ownership before quota reservation, provider calls or service-role writes.
  if (typeof body.projectId !== "string" || !UUID.test(body.projectId)) return NextResponse.json({ ok: false, error: "Choose a project first." }, { status: 400 });
  if (body.regenerateId != null && (typeof body.regenerateId !== "string" || !UUID.test(body.regenerateId))) return NextResponse.json({ ok: false, error: "Invalid saved draft." }, { status: 400 });
  if (body.regenerateId && (typeof body.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(body.expectedUpdatedAt)))) return NextResponse.json({ ok: false, error: "Reopen the saved draft to get its current revision before regenerating." }, { status: 409 });
  const projectId = body.projectId;
  const admin = createAdminClient();
  const { data: ownedProject, error: projectError } = await admin.from("projects")
    .select("id,name,title,description,problem,target_users,startup_stage")
    .eq("id", projectId).eq("user_id", user.userId).maybeSingle();
  if (projectError) return NextResponse.json({ ok: false, error: "Could not verify that project. Try again." }, { status: 503 });
  if (!ownedProject) return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
  const project = {
    name: (ownedProject.name ?? ownedProject.title ?? "").trim(),
    description: (ownedProject.description ?? "").trim().slice(0, 600),
    problem: (ownedProject.problem ?? "").trim().slice(0, 400),
    targetUsers: (ownedProject.target_users ?? "").trim().slice(0, 200),
    stage: (ownedProject.startup_stage ?? "").trim(),
  };
  const isDoc = spec.shape === "sections";
  const regenerateId = body.regenerateId ?? null;
  let existing: { id: string; updated_at: string } | null = null;
  if (regenerateId) {
    const r = await admin.from("work_items").select("id,updated_at")
      .eq("id", regenerateId).eq("user_id", user.userId).eq("project_id", projectId).eq("kind", spec.id).maybeSingle();
    if (r.error) return NextResponse.json({ ok: false, error: "Could not verify that draft. Try again." }, { status: 503 });
    if (!r.data || typeof r.data.updated_at !== "string") return NextResponse.json({ ok: false, error: "That draft is not in this project or does not match this kind of work." }, { status: 404 });
    if (r.data.updated_at !== body.expectedUpdatedAt) return NextResponse.json({ ok: false, error: "The saved draft changed. Reopen it before regenerating." }, { status: 409 });
    existing = r.data;
  }
  const isRegeneration = Boolean(isDoc && existing);
  const reservation = isDoc && !isRegeneration ? documentReservation(user.userId,projectId,spec.id) : null;
  if (reservation) {
    const plan = await getEffectivePlan(user.userId);
    const reserved = await reserveDocument(admin,reservation,plan).catch(()=>"unavailable");
    if(reserved !== "reserved") {
      if(reserved === "limit") return NextResponse.json({ok:false,error:docAccess("free",2).message,upgradeUrl:"/upgrade"},{status:402});
      return NextResponse.json({ok:false,error:"Could not reserve a document slot. Please try again."},{status:503});
    }
  }
  try {
  // Short messages are part of the daily loop, so they use the daily-loop allowance, not the general one.
  const blocked = await gateAIUsage(user.userId, isDoc ? "general" : "core");
  if (blocked) return blocked;

  const result = await generateWork(admin, user.userId, { spec, values, projectId, project, voice: await loadVoice(user.userId), founderName: await loadFounderName(user.userId) });
  if (!result) return NextResponse.json({ ok: false, error: "BuildMind could not prepare this just now. Nothing was used up on your side. Please try again." }, { status: 502 });

  const row = { user_id: user.userId, project_id: projectId, kind: spec.id, title: result.title, inputs: values, payload: result, edits: {}, status: "draft", note: null, updated_at: new Date().toISOString() };
  try {
    if (regenerateId && existing) {
      // A moved, edited, or deleted row can never turn a regeneration into a new draft.
      const { data, error: upErr } = await admin.from("work_items").update({ title: row.title, inputs: row.inputs, payload: row.payload, edits: {}, status: "draft", updated_at: row.updated_at })
        .eq("id", regenerateId).eq("user_id", user.userId).eq("project_id", projectId).eq("kind", spec.id).eq("updated_at", existing.updated_at)
        .select("*").maybeSingle();
      if (upErr) return NextResponse.json({ ok: false, error: "Could not save the regenerated draft. Check the library before retrying." }, { status: 503 });
      if (!data) return NextResponse.json({ ok: false, error: "The saved draft changed while preparing. Reopen it before retrying." }, { status: 409 });
      return NextResponse.json({ ok: true, saved: true, item: data });
    }
    if(reservation){
      const finished=await finishDocument(admin,reservation,row.title,row.inputs,row.payload).catch(()=>({status:"unavailable",item:undefined}));
      if((finished.status==="saved"||finished.status==="replayed")&&finished.item) return NextResponse.json({ok:true,saved:true,item:finished.item});
      if(finished.status==="unavailable")return NextResponse.json({ok:false,error:"Could not confirm the document save. Check your Library before retrying."},{status:503});
      return NextResponse.json({ok:true,saved:false,item:{id:null,...row}});
    }
    const { data, error: insErr } = await admin.from("work_items").insert(row).select("*").single();
    if (insErr || !data) return NextResponse.json({ ok: true, saved: false, item: { id: null, ...row } });
    return NextResponse.json({ ok: true, saved: true, item: data });
  } catch {
    if (regenerateId) return NextResponse.json({ ok: false, error: "Could not save the regenerated draft. Check the library before retrying." }, { status: 503 });
    return NextResponse.json({ ok: true, saved: false, item: { id: null, ...row } });
  }
  } finally { if(reservation) await releaseDocument(admin,reservation); }
}

export async function POST(request: Request) {
  return withJobCost("work_draft", () => postInner(request));
}
