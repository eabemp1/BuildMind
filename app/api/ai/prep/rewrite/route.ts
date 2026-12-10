/**
 * POST /api/ai/prep/rewrite: "Rewrite for <channel>", an explicit founder action on one saved outreach draft.
 * It returns a PROPOSAL and saves nothing: the saved draft, its edits and its channel are unchanged until the founder
 * uses the proposal in the page (which saves through /api/ai/prep/record). A failure changes nothing.
 * Never sends anything.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { gateAIUsage } from "@/app/api/ai/_usageGate";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadProject } from "@/lib/prep/engine";
import { callModelJSON } from "@/lib/ai-providers";
import { isChannel } from "@/lib/prep/channels";
import { checkRewrite, rewritePrompt } from "@/lib/prep/channelRewrite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const Body = z.object({ id: z.string().uuid(), channel: z.string().max(20), text: z.string().min(10).max(4000) });

export async function POST(request: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const p = Body.safeParse(await request.json().catch(() => null));
  if (!p.success || !isChannel(p.data.channel)) return NextResponse.json({ ok: false, error: "Invalid request" }, { status: 400 });
  if (!hasAdminEnv()) return NextResponse.json({ ok: false, error: "Not available." }, { status: 503 });
  const { id, channel, text } = p.data;

  const admin = createAdminClient();
  const { data } = await admin.from("prepared_work").select("kind,project_id").eq("id", id).eq("user_id", user.userId).maybeSingle();
  const row = data as { kind: string; project_id: string | null } | null;
  if (!row) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  if (row.kind !== "outreach") return NextResponse.json({ ok: false, error: "Only outreach drafts can be rewritten for a channel." }, { status: 400 });

  const blocked = await gateAIUsage(user.userId, "general");
  if (blocked) return blocked;

  const proj = await loadProject(admin, user.userId, row.project_id);
  const founderText = [proj.name, proj.description, proj.problem, proj.targetUsers, proj.stage].filter(Boolean).join(". ");
  let raw: unknown;
  try { raw = await callModelJSON<unknown>([{ role: "user", content: rewritePrompt(channel, text, founderText) }], { maxTokens: 900 }); }
  catch { return NextResponse.json({ ok: false, error: "Could not rewrite this just now. Your draft is unchanged." }, { status: 502 }); }
  const out = checkRewrite(channel, raw, text, founderText);
  if (!out) return NextResponse.json({ ok: false, error: "The rewrite did not pass the checks, so it was not offered. Your draft is unchanged." }, { status: 422 });
  return NextResponse.json({ ok: true, channel, subject: out.subject, text: out.text });
}
