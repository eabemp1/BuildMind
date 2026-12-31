import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { completeAdminRows } from "@/lib/server/adminDashboardRead";
import { isAdminUser } from "@/lib/server/adminAuth";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!(await isAdminUser(user?.id ?? ""))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const admin = createAdminClient();
  try {
    const data=await completeAdminRows(admin,"testimonials","id,user_id,display_name,avatar_url,streak,stage,quote,rating,is_public,source,created_at,approved_at",["id"]);
    data.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
    return NextResponse.json({testimonials:data},{headers:{"Cache-Control":"private, no-store"}});
  } catch { return NextResponse.json({error:"Testimonial data unavailable."},{status:503}); }
}

export async function PATCH(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!(await isAdminUser(user?.id ?? ""))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { id, approve } = await req.json();
  if (typeof id !== "string" || !id || typeof approve !== "boolean") return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("testimonials")
    .update({ approved_at: approve ? new Date().toISOString() : null })
    .eq("id", id).select("id").maybeSingle();

  if (error || !data) return NextResponse.json({ error: "Approval not confirmed." }, { status: 409 });
  return NextResponse.json({ ok: true });
}
