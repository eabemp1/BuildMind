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
import { isChannel } from "@/lib/prep/channels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ORDER = ["prepared", "edited", "used", "sent"] as const;
const Body = z.object({
  id: z.string().uuid(),
  /** Save order from the browser (increasing). A save older than one already stored is refused, so it cannot overwrite a newer edit. */
  seq: z.number().int().positive().optional(),
  event: z.enum(["edited", "used", "sent", "outcome", "channel"]),
  /** With event "channel": where the founder is preparing to share this draft. Stored with the draft; the text is not touched. */
  channel: z.string().max(20).optional(),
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
  // save_seq comes from 20261204000100_prepared_work_save_seq.sql. Until that is applied the guard is off and saves work as before.
  let guarded = true;
  let { data: row, error: readErr } = await admin.from("prepared_work").select("id, kind, payload, chosen_variant, final_text, status, outcome, save_seq").eq("id", b.id).eq("user_id", user.userId).maybeSingle();
  if (readErr && /save_seq/i.test(readErr.message ?? "")) {
    guarded = false;
    ({ data: row, error: readErr } = await admin.from("prepared_work").select("id, kind, payload, chosen_variant, final_text, status, outcome").eq("id", b.id).eq("user_id", user.userId).maybeSingle());
  }
  if (readErr) return NextResponse.json({ ok: false, error: "Could not save that. Try again." }, { status: 500 });
  if (!row) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (b.event === "channel") {
    // Only an outreach draft has a channel. The draft text, status and variant are left exactly as they are.
    if (!isChannel(b.channel)) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
    if ((row as { kind?: string }).kind !== "outreach") return NextResponse.json({ ok: false, error: "Only outreach drafts have a channel." }, { status: 400 });
    patch.payload = { ...((row.payload as Record<string, unknown> | null) ?? {}), channel: b.channel };
  } else if (b.event === "outcome") {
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

  const seq = b.seq ?? 0;
  const storedSeq = Number((row as { save_seq?: number | null }).save_seq ?? 0);
  // The same save again (a retry) is already applied: say so rather than failing.
  if (guarded && seq && storedSeq === seq) return NextResponse.json({ ok: true, status: row.status, alreadyApplied: true, guarded });
  if (guarded && seq && storedSeq > seq) return NextResponse.json({ ok: false, superseded: true, error: "A newer version is already saved." }, { status: 409 });
  if (guarded && seq) patch.save_seq = seq;
  // The seq check is in the UPDATE itself (save_seq < seq), so two saves arriving together cannot both win:
  // the database applies one and the other matches no row.
  const base = admin.from("prepared_work").update(patch).eq("id", b.id).eq("user_id", user.userId);
  if (guarded && seq) {
    const { data: applied, error: e2 } = await base.lt("save_seq", seq).select("id");
    if (e2) return NextResponse.json({ ok: false, error: "Could not save that. Try again." }, { status: 500 });
    if (!applied || (applied as unknown[]).length === 0) return NextResponse.json({ ok: false, superseded: true, error: "A newer version is already saved." }, { status: 409 });
  } else {
    const { error } = await base;
    if (error) return NextResponse.json({ ok: false, error: "Could not save that. Try again." }, { status: 500 });
  }
  // `guarded` says whether the save-order guard (save_seq) was active for this save. False means the migration is missing.
  return NextResponse.json({ ok: true, status: (patch.status as string | undefined) ?? row.status, guarded: guarded && Boolean(seq) });
}
