import { NextResponse } from "next/server";
import { z } from "zod";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
const Body = z.object({ predictionId: z.string().uuid(), projectId: z.string().uuid() });

/**
 * The founder links an analysis that has no project to one of their own projects. Only an unassigned analysis can be
 * linked (the update itself requires project_id to be null), so an analysis can never be moved between projects here.
 */
export async function POST(req: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: "Invalid request" }, { status: 400 });
  if (!hasAdminEnv()) return NextResponse.json({ success: false, error: "Not available." }, { status: 503 });
  const admin = createAdminClient();
  const { data: project } = await admin.from("projects").select("id").eq("id", p.data.projectId).eq("user_id", user.userId).maybeSingle();
  if (!project) return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
  const { data: hit, error } = await admin.from("break_predictions").update({ project_id: p.data.projectId }).eq("id", p.data.predictionId).eq("user_id", user.userId).is("project_id", null).select("id");
  if (error) return NextResponse.json({ success: false, error: "Could not link it. Nothing changed. Try again." }, { status: 500 });
  if (Array.isArray(hit) && hit.length > 0) return NextResponse.json({ success: true });
  const { data: row } = await admin.from("break_predictions").select("project_id").eq("id", p.data.predictionId).eq("user_id", user.userId).maybeSingle();
  if (!row) return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
  return row.project_id === p.data.projectId ? NextResponse.json({ success: true }) : NextResponse.json({ success: false, error: "This analysis is already linked to a project.", reason: "already_linked" }, { status: 409 });
}
