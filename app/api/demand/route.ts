/**
 * POST /api/demand — start a Demand Check in the background (Builder plan, counts against the AI allowance).
 * GET  /api/demand?projectId= — the latest check for that project.
 */
import { withJobCost, setJobUser } from "@/lib/server/jobCost";
import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { refundAIUsage } from "@/lib/server/aiUsageRefund";
import { gateAIUsage } from "@/app/api/ai/_usageGate";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkDemand } from "@/lib/demand/engine";
import { sanitizePromptInput } from "@/lib/agents";
import { admitHeavyRun } from "@/lib/server/heavyRuns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({
  projectId: z.string().uuid().nullable().optional(),
  country: z.string().min(2).max(60),
  city: z.string().max(60).optional().default(""),
  customer: z.string().min(3).max(160),
  problem: z.string().min(3).max(240),
});

async function postInner(req: NextRequest) {
  const auth = await getRouteUser();
  if (!auth) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  setJobUser(auth.userId);
  if (auth.plan === "free") return NextResponse.json({ ok: false, error: "The Demand Check is part of the Builder plan." }, { status: 403 });
  let body: z.infer<typeof Body>;
  try { body = Body.parse(await req.json()); } catch { return NextResponse.json({ ok: false, error: "Add your country and what people need." }, { status: 400 }); }

  const admin = createAdminClient();
  if (body.projectId) {
    const { data: proj } = await admin.from("projects").select("id").eq("id", body.projectId).eq("user_id", auth.userId).maybeSingle();
    if (!proj) return NextResponse.json({ ok: false, error: "Project not found." }, { status: 404 });
  }
  const input = {
    country: sanitizePromptInput(body.country, 60), city: sanitizePromptInput(body.city, 60),
    customer: sanitizePromptInput(body.customer, 160), problem: sanitizePromptInput(body.problem, 240),
  };

  const since = new Date(Date.now() - 6 * 60_000).toISOString();
  const { data: live } = await admin.from("demand_runs").select("id,project_id").eq("user_id", auth.userId).eq("status", "running").gte("created_at", since).limit(1).maybeSingle();
  // A check already running for this project is joined; one running for another project is named, never shown as this project's.
  if (live?.id && (live.project_id ?? null) === (body.projectId ?? null)) return NextResponse.json({ ok: true, runId: live.id });
  if (live?.id) return NextResponse.json({ ok: false, error: "A demand check is already running for another project. Wait for it to finish (a few minutes), then check this one." }, { status: 409 });

  const admit = await admitHeavyRun(auth.userId);
  if (!admit.allowed) return NextResponse.json({ ok: false, error: admit.reason, retryAfterMinutes: admit.retryAfterMinutes }, { status: 429 });

  // Spend the allowance last: a bad form, a check already running, or a busy server costs nothing.
  const blocked = await gateAIUsage(auth.userId, "general");
  if (blocked) return blocked;

  const { data: row, error } = await admin.from("demand_runs").insert({ user_id: auth.userId, project_id: body.projectId ?? null, status: "running", input }).select("id").single();
  if (error || !row) return NextResponse.json({ ok: false, error: "Could not start the check. Has the demand_runs table been created?" }, { status: 500 });

  after(async () => {
    try {
      // Stop before the platform cuts the function off, so the run is marked failed with a clear message.
      const HARD_LIMIT_MS = (maxDuration - 20) * 1000;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const run = await Promise.race([
        checkDemand(input, admit.light),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("The check took too long and was stopped. Try again.")), HARD_LIMIT_MS); }),
      ]).finally(() => clearTimeout(timer));
      // A check that could not finish is not a finished check with zero demand: mark it failed, keep what it found, give the request back.
      if (run.incomplete) {
        await refundAIUsage(auth.userId, "general");
        await admin.from("demand_runs").update({ status: "failed", error: run.incomplete.slice(0, 300), result: run, signal_count: 0, finished_at: new Date().toISOString() }).eq("id", row.id);
        return;
      }
      await admin.from("demand_runs").update({ status: "done", result: run, signal_count: run.signals.length, finished_at: new Date().toISOString() }).eq("id", row.id);
    } catch (e) {
      await refundAIUsage(auth.userId, "general"); // the check failed on our side: give the request back
      await admin.from("demand_runs").update({ status: "failed", error: String((e as Error)?.message ?? e).slice(0, 300), finished_at: new Date().toISOString() }).eq("id", row.id);
    }
  });
  return NextResponse.json({ ok: true, runId: row.id });
}

export async function GET(req: NextRequest) {
  const auth = await getRouteUser();
  if (!auth) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const projectId = req.nextUrl.searchParams.get("projectId");
  let q = createAdminClient().from("demand_runs").select("id,status,result,error,created_at,input").eq("user_id", auth.userId).order("created_at", { ascending: false }).limit(1);
  if (projectId) q = q.eq("project_id", projectId);
  const { data } = await q.maybeSingle();
  const run = data && data.status === "running" && Date.now() - new Date(data.created_at).getTime() > 6 * 60_000
    ? { ...data, status: "failed", error: "The check was cut off. Try again." } : data;
  return NextResponse.json({ ok: true, run: run ?? null });
}

export async function POST(req: NextRequest) {
  return withJobCost("demand_check", () => postInner(req));
}
