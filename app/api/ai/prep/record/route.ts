/**
 * POST /api/ai/prep/record: saves what the founder did with a prepared draft (an edit, using it, sending it, the outcome).
 * The Work editor posted here but no route existed, so edits never reached the database while the page said "Recorded".
 *
 * Idempotent: the body says what the draft IS now, not "add one more edit", so a retry or a duplicate is harmless.
 * The status only moves forward (prepared, edited, used, sent), so a late "edited" cannot undo "sent".
 * The founder's words are stored as typed and never sent to a model here.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { editRatio } from "@/lib/prep/learning";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ORDER = ["prepared", "edited", "used", "sent"] as const;
const Body = z.object({
  id: z.string().uuid(),
  event: z.enum(["edited", "used", "sent", "outcome"]),
  variantId: z.string().max(40).optional(),
  originalText: z.string().max(8000).optional(),
  finalText: z.string().max(8000).optional(),
  outcome: z.string().max(60).optional(),
});

export async function POST(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  if (!hasAdminEnv()) return NextResponse.json({ ok: false, error: "Not available." }, { status: 503 });
  const b = p.data;

  const admin = createAdminClient();
  const { data: row, error: readErr } = await admin.from("prepared_work").select("id, payload, chosen_variant, final_text, status, outcome").eq("id", b.id).eq("user_id", user.userId).maybeSingle();
  if (readErr) return NextResponse.json({ ok: false, error: "Could not save that. Try again." }, { status: 500 });
  if (!row) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (b.event === "outcome") {
    if (!b.outcome) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
    patch.outcome = b.outcome;
    patch.outcome_at = new Date().toISOString();
  } else {
    const variants = ((row.payload as { variants?: Array<{ id: string; text: string }> } | null)?.variants ?? []);
    const variant = variants.find((v) => v.id === b.variantId);
    if (typeof b.finalText === "string" && b.finalText.trim()) {
      patch.final_text = b.finalText;
      const original = b.originalText ?? variant?.text ?? "";
      patch.edit_ratio = Number(editRatio(original, b.finalText).toFixed(3));
    }
    if (variant) patch.chosen_variant = variant.id;
    const next = ORDER.indexOf(b.event);
    const cur = ORDER.indexOf(row.status as (typeof ORDER)[number]);
    if (next > cur) patch.status = b.event;
  }

  const { error } = await admin.from("prepared_work").update(patch).eq("id", b.id).eq("user_id", user.userId);
  if (error) return NextResponse.json({ ok: false, error: "Could not save that. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true, status: (patch.status as string | undefined) ?? row.status });
}
