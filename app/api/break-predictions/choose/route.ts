import { NextResponse } from "next/server";
import { z } from "zod";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { createAdminClient } from "@/lib/supabase/admin";
import { chooseTest } from "@/lib/server/breakPredictions";

export const dynamic = "force-dynamic";

const Body = z.object({
  predictionId: z.string().uuid(),
  testId: z.string().min(1).max(80),
  choose: z.boolean().optional(),
  /** The founder's click order, from the browser. Lets the server refuse a slower, older click. */
  seq: z.number().int().nonnegative().optional(),
  /** The project the founder has open. The analysis must belong to exactly this project. */
  projectId: z.string().uuid().optional(),
});

/** The founder picks (or drops) a teardown test as today's action. */
export async function POST(req: Request) {
  const user = await getRouteUser();
  if (!user) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request" }, { status: 400 });
  const r = await chooseTest(createAdminClient(), { userId: user.userId, ...parsed.data });
  if (r.ok) return NextResponse.json({ success: true, actionId: r.actionId, guard: r.guard });
  if (r.reason === "superseded") return NextResponse.json({ success: false, error: "A newer choice is already saved.", reason: "superseded" }, { status: 409 });
  if (r.reason === "unassigned") return NextResponse.json({ success: false, error: "This analysis is not linked to a project. Link it to one first.", reason: "unassigned" }, { status: 409 });
  if (r.reason === "wrong_project") return NextResponse.json({ success: false, error: "This analysis belongs to a different project.", reason: "wrong_project" }, { status: 409 });
  if (r.reason === "not_found") return NextResponse.json({ success: false, error: "That test is no longer open.", reason: "not_found" }, { status: 404 });
  return NextResponse.json({ success: false, error: "Could not save your choice. Nothing changed. Try again.", reason: "failed" }, { status: 500 });
}
