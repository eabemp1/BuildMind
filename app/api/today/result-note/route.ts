/**
 * GET  /api/today/result-note?task=…&project=…   the note saved for this task, if any
 * POST /api/today/result-note {task, projectId, note}   save it (an empty note clears it)
 *
 * The "what happened" note on a prepared plan. It used to be sent to the coach's short memory and
 * cleared from the box, so reopening the plan showed nothing. It is now kept per task and project and shown again.
 * Saving a note is not the same as logging a result: it never marks the task done.
 */
import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { resultNoteKey } from "@/lib/today/resultNoteKey";

export const dynamic = "force-dynamic";
const H = { "Cache-Control": "private, no-store" };
const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(req: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const task = (q.get("task") ?? "").slice(0, 2000);
  const project = q.get("project");
  if (!task || !hasAdminEnv()) return NextResponse.json({ ok: true, note: null }, { headers: H });
  const { data } = await createAdminClient().from("user_behavior_state").select("value").eq("user_id", user.userId)
    .eq("key", resultNoteKey(task, project && UUID.test(project) ? project : null)).maybeSingle();
  const v = data?.value as { note?: string; savedAt?: string } | null;
  return NextResponse.json({ ok: true, note: v?.note ?? null, savedAt: v?.savedAt ?? null }, { headers: H });
}

export async function POST(req: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { task?: unknown; projectId?: unknown; note?: unknown };
  const task = typeof b.task === "string" ? b.task.slice(0, 2000) : "";
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 1000) : "";
  const project = typeof b.projectId === "string" && UUID.test(b.projectId) ? b.projectId : null;
  if (!task || !hasAdminEnv()) return NextResponse.json({ ok: false }, { status: 400 });
  const admin = createAdminClient();
  const key = resultNoteKey(task, project);
  const now = new Date().toISOString();
  const { error } = note
    ? await admin.from("user_behavior_state").upsert({ user_id: user.userId, key, value: { note, savedAt: now }, updated_at: now }, { onConflict: "user_id,key" })
    : await admin.from("user_behavior_state").delete().eq("user_id", user.userId).eq("key", key);
  return NextResponse.json({ ok: !error }, { status: error ? 500 : 200 });
}
