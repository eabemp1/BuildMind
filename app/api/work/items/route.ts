/**
 * /api/work/items — the founder's Work library.
 *   GET            list (newest first) and the project defaults used to pre-fill forms
 *   GET ?id=       one full item
 *   PATCH {id, edits?, status?, note?}   save edits, mark used or sent
 *   DELETE ?id=    remove one
 * Every query is scoped to the signed-in founder.
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadProject } from "@/lib/prep/engine";
import { sanitizeText } from "@/lib/work/shape";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;
const STATUSES = ["draft", "used", "sent"];

export async function GET(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!hasAdminEnv()) return NextResponse.json({ ok: true, items: [], project: null, setup: true });
  const admin = createAdminClient();
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  if (id) {
    if (!UUID.test(id)) return NextResponse.json({ ok: false }, { status: 400 });
    const { data } = await admin.from("work_items").select("*").eq("id", id).eq("user_id", user.userId).maybeSingle();
    const headers = { "Cache-Control": "private, no-store" };
    if (!data) return NextResponse.json({ ok: false }, { status: 404, headers });
    // Resolve the immutable saved item's project, not the current selector or URL.
    let projectName: string | null = null;
    if (data.kind === "evidence_test" && data.project_id) {
      try {
        const ownedProject = await admin.from("projects").select("name")
          .eq("id", data.project_id).eq("user_id", user.userId).maybeSingle();
        if (!ownedProject.error && typeof ownedProject.data?.name === "string") {
          projectName = ownedProject.data.name.trim() || null;
        }
      } catch { /* keep the label explicitly unavailable, never fall back to the selector */ }
    }
    return NextResponse.json({ ok: true, item: data, projectName }, { headers });
  }
  const selected = params.get("projectId");
  const [{ data, error }, project, prepRes] = await Promise.all([
    admin.from("work_items").select("id, kind, title, status, updated_at, project_id").eq("user_id", user.userId).order("updated_at", { ascending: false }).limit(300),
    selected && UUID.test(selected) ? loadProject(admin, user.userId, selected) : Promise.resolve(null),
    // Drafts prepared from a task (a post draft from Today, say) live in prepared_work. Listed here so the Library is the whole list.
    admin.from("prepared_work").select("id, kind, task_text, status, updated_at, project_id, outcome, title:payload->>title").eq("user_id", user.userId).order("updated_at", { ascending: false }).limit(100),
  ]);
  const prepRows = prepRes.error ? [] : (prepRes.data ?? []).map((r: { id: string; kind: string; task_text: string | null; status: string | null; updated_at: string; title: string | null; project_id: string | null; outcome: string | null }) => ({
    id: `prep:${r.id}`, kind: r.kind, title: r.title || (r.task_text ?? "Prepared draft").slice(0, 90), status: r.status === "prepared" || !r.status ? "draft" : r.status, updated_at: r.updated_at, source: "prep" as const, task: r.task_text ?? "", project_id: r.project_id, outcome: r.outcome ?? null,
  }));
  // Each draft says which project it belongs to, so a founder with several projects can tell them apart.
  const { data: projs } = await admin.from("projects").select("id, name").eq("user_id", user.userId).limit(50);
  const names = new Map((projs ?? []).map((p: { id: string; name: string | null }) => [p.id, p.name ?? ""]));
  const tag = <T extends { project_id?: string | null }>(r: T) => ({ ...r, project: r.project_id ? names.get(r.project_id) || null : null });
  const merged = [...(error ? [] : data ?? []), ...prepRows].map(tag).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  return NextResponse.json({ ok: true, setup: Boolean(error), items: merged, projects: names.size, project: project ? { name: project.name, targetUsers: project.targetUsers, problem: project.problem, description: project.description, stage: project.stage } : null });
}

export async function PATCH(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { id?: string; edits?: unknown; status?: string; note?: unknown };
  if (!body.id || !UUID.test(body.id)) return NextResponse.json({ ok: false }, { status: 400 });
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.edits && typeof body.edits === "object") {
    const edits: Record<string, string> = {};
    for (const [k, v] of Object.entries(body.edits as Record<string, unknown>).slice(0, 8)) {
      if (/^v\d$/.test(k) && typeof v === "string") edits[k] = v.slice(0, 8000);
    }
    patch.edits = edits;
  }
  if (body.status) { if (!STATUSES.includes(body.status)) return NextResponse.json({ ok: false }, { status: 400 }); patch.status = body.status; }
  if (body.note !== undefined) patch.note = sanitizeText(body.note, 500) || null;
  const admin = createAdminClient();
  const { error } = await admin.from("work_items").update(patch).eq("id", body.id).eq("user_id", user.userId);
  return NextResponse.json({ ok: !error });
}

export async function DELETE(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !UUID.test(id)) return NextResponse.json({ ok: false }, { status: 400 });
  const { error } = await createAdminClient().from("work_items").delete().eq("id", id).eq("user_id", user.userId);
  return NextResponse.json({ ok: !error });
}
