import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { OutcomeScope, WorkOutcomeReceipt, WorkOutcomeRequest } from "@/lib/work/outcomeContract";
import { checkLiveWorkProject } from "@/lib/work/outcomeServer";
import { workOutcomePilotEnabledFor } from "@/lib/work/outcomePilot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (status: number, code: string) => NextResponse.json({ ok: false, code }, { status, headers });
const scopeErrors = {
  not_found: [404, "not_found"],
  inactive: [403, "live_project_not_verified"],
  unavailable: [503, "unavailable"],
} as const;

async function withScope<T extends { projectId: string }>(select: () => T | null | Promise<T | null>, use: (state: {
  input: T; user: string; db: ReturnType<typeof createAdminClient>; snapshot: [string | null, string | null, string | null];
}) => Promise<NextResponse>) {
  if (process.env.WORK_OUTCOME_LINEAGE !== "1") return fail(404, "disabled");
  try {
    const account = await getRouteUser();
    if (!account) return fail(401, "sign_in_required");
    if (!workOutcomePilotEnabledFor(account.userId)) return fail(404, "disabled");
    if (!hasAdminEnv()) return fail(503, "unavailable");
    const input = await select();
    if (input === null) return fail(400, "invalid");
    const user = account.userId;
    const db = createAdminClient();
    const project = input.projectId;
    const scope = await checkLiveWorkProject(db, user, project);
    if (scope.state !== "live") {
      const [status, code] = scopeErrors[scope.state];
      return fail(status, code);
    }
    return await use({ input, user, db, snapshot: scope.snapshot });
  } catch {
    return fail(503, "unavailable");
  }
}

export function GET(request: Request) {
  return withScope(() => {
    const query = new URL(request.url).searchParams;
    if (new Set(query.keys()).size !== Array.from(query.keys()).length) return null;
    const value = OutcomeScope.safeParse(Object.fromEntries(query));
    return value.success ? value.data : null;
  }, async ({ input, user, db, snapshot }) => {
    const { workId, projectId, operationId } = input;
    const r = await db.rpc("read_work_outcome_receipt", {
      p_user: user, p_project: projectId, p_work: workId, p_operation: operationId ?? null, p_snapshot: snapshot,
    });
    if (r.error) return fail(503, "unavailable");
    if (r.data?.code === "not_found") return fail(404, "not_found");
    if (r.data?.code === "inactive") return fail(403, "live_project_not_verified");
    const receipt = WorkOutcomeReceipt.safeParse(r.data);
    if (r.data?.code !== "ok" || !receipt.success) return fail(503, "unavailable");
    return NextResponse.json({ ok: true, workId, projectId, operationId: operationId ?? null, ...receipt.data }, { headers });
  });
}

async function parseSmallOutcome(request: Request): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") ?? "") || !request.body) return null;
  const stream = request.body.getReader();
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0, value = "";
    while (true) {
      const part = await stream.read();
      if (part.done) return JSON.parse(value + decoder.decode());
      size += part.value.byteLength;
      if (size > 2048) {
        await stream.cancel().catch(() => {});
        return null;
      }
      value += decoder.decode(part.value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    stream.releaseLock();
  }
}

export function POST(request: Request) {
  return withScope(async () => {
    const value = WorkOutcomeRequest.safeParse(await parseSmallOutcome(request));
    return value.success ? value.data : null;
  }, async ({ input, user, db, snapshot }) => {
    const { workId, projectId, operationId, confirmed, kind, subject, correctsId } = input;
    const r = await db.rpc("record_work_outcome", {
      p_user: user, p_project: projectId, p_work: workId, p_operation: operationId,
      p_kind: kind, p_subject: subject, p_confirmed: confirmed, p_snapshot: snapshot, p_corrects: correctsId ?? null,
    });
    if (r.error) return fail(503, "unavailable");
    if (r.data === "created" || r.data === "replayed") return NextResponse.json({
      ok: true, code: r.data === "created" ? "recorded" : "replayed", workId, projectId, operationId,
    }, { status: r.data === "created" ? 201 : 200, headers });
    if (r.data === "inactive") return fail(403, "live_project_not_verified");
    if (r.data === "not_found") return fail(404, "not_found");
    if (r.data === "conflict") return fail(409, "conflict");
    if (r.data === "invalid") return fail(400, "invalid");
    return fail(503, "unavailable");
  });
}
