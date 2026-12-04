/**
 * POST /api/discovery/signal: "I'd use an answer to this", once per person per question.
 * It counts a click. It is not demand, verifies nothing and promises no research round.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { discoveryGuard } from "@/lib/discovery/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ questionKey: z.string().regex(/^[a-z0-9:_-]{3,80}$/) });

export async function POST(request: Request) {
  const g = await discoveryGuard();
  if ("res" in g) return g.res;
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  const admin = createAdminClient();
  const { data: existing, error: readErr } = await admin.from("discovery_signals").select("question_key").eq("user_id", g.userId).eq("question_key", p.data.questionKey).maybeSingle();
  if (readErr) return NextResponse.json({ ok: false, error: "Could not save. Try again." }, { status: 500 });
  if (existing) return NextResponse.json({ ok: true, alreadyCounted: true });
  const { error } = await admin.from("discovery_signals").insert({ user_id: g.userId, question_key: p.data.questionKey });
  // A second request at the same instant hits the primary key: that is still "counted once".
  if (error && !/duplicate|unique|23505/i.test(error.message ?? "")) return NextResponse.json({ ok: false, error: "Could not save. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true, alreadyCounted: Boolean(error) });
}
