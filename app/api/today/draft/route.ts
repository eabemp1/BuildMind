/**
 * GET /api/today/draft?task=…&mk=… — is there already a saved draft for today's task? Read-only: it looks up the
 * same cached row /api/ai/prep would serve and returns its shape, never generating anything.
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { prepKindFor } from "@/lib/prep/kinds";
import { acceptDayKey } from "@/lib/actionId";
import { resolveActionId } from "@/lib/server/actionPin";
import { draftKeyFor, getActionInstance } from "@/lib/server/actionInstance";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const url = new URL(request.url);
  const task = (url.searchParams.get("task") ?? "").slice(0, 600);
  const mk = url.searchParams.get("mk");
  const kind = task.length >= 4 ? prepKindFor(task, mk) : null;
  if (!kind || !hasAdminEnv()) return NextResponse.json({ ok: true, draft: null });

  // Same key /api/ai/prep serves: the saved action ID for this project and the founder's local day.
  const admin = createAdminClient();
  const project = url.searchParams.get("project");
  const projectId = project && /^[0-9a-f-]{36}$/i.test(project) ? project : null;
  const day = acceptDayKey(url.searchParams.get("day"));
  const actionId = await resolveActionId(admin, user.userId, { projectId: projectId ?? "no-project", dayKey: day, task });
  // Today only offers a draft that belongs to THIS action instance (or a chosen Break test's own id). Never a wording-only match:
  // not another instance with the same words, not a draft saved before instances. Those stay reachable from Work history by their id.
  const instance = actionId.startsWith("pin:") ? null : projectId ? await getActionInstance(admin, user.userId, { projectId, dayKey: day, task }) : null;
  if (!actionId.startsWith("pin:") && !instance) return NextResponse.json({ ok: true, draft: null }, { headers: { "Cache-Control": "private, no-store" } });
  const key = draftKeyFor(actionId, instance, kind);
  const { data, error } = await admin.from("prepared_work").select("id,payload").eq("user_id", user.userId).eq("day", day).eq("task_hash", key).maybeSingle();
  if (error || !data) return NextResponse.json({ ok: true, draft: null }, { headers: { "Cache-Control": "private, no-store" } });
  const rowId = (data as { id?: string }).id;
  const p = (data as { payload?: { degraded?: boolean; variants?: unknown[]; sections?: unknown[] } }).payload ?? {};
  return NextResponse.json({
    ok: true,
    draft: { id: rowId ?? null, instance, degraded: Boolean(p.degraded), variants: Array.isArray(p.variants) ? p.variants.map(() => 1) : [], sections: Array.isArray(p.sections) ? p.sections.map(() => 1) : [] },
  }, { headers: { "Cache-Control": "private, no-store" } });
}
