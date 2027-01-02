import { NextResponse } from "next/server";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { hasAdminEnv } from "@/app/api/ai/_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { createVoiceOpenAITranscriber } from "@/lib/voiceOpenAITranscription";
import { readVoiceRequestBody } from "@/lib/voiceRequestBody";
import { createVoiceTranscriptionBoundary } from "@/lib/voiceTranscriptionBoundary";

import { voiceReflectionEnabledFor } from "@/lib/voiceReflectionPilot";
import { resolveVoiceReflectionProvider } from "@/lib/server/voiceReflectionProvider";
import { reserveOpenAIVoice } from "@/lib/server/openaiBudget";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const outcomes = ["completed", "partial", "blocked", "learned"];

export async function POST(request: Request) {
  const reply = (body: unknown, status: number) =>
    NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
  if (process.env.VOICE_REFLECTION_PILOT !== "1") return reply({ ok: false, code: "disabled" }, 404);
  const user = await getRouteUser();
  if (!user || !voiceReflectionEnabledFor(user.userId)) return reply({ ok: false, code: "disabled" }, 404);
  const provider = resolveVoiceReflectionProvider();
  if (!provider || !hasAdminEnv()) return reply({ ok: false, code: "unavailable" }, 503);
  const projectId = (request.headers.get("x-voice-project") ?? "").toLowerCase();
  const checkinId = (request.headers.get("x-voice-checkin") ?? "").toLowerCase();
  const operationId = (request.headers.get("x-voice-attempt") ?? "").toLowerCase();
  const dayKey = request.headers.get("x-voice-day") ?? "";
  if (![projectId, checkinId, operationId].every(value => UUID.test(value)) || !DAY.test(dayKey)) {
    return reply({ ok: false, code: "invalid" }, 400);
  }

  const audio = await readVoiceRequestBody(request);
  if (!audio.ok) return reply({ ok: false, code: audio.status === 408 ? "cancelled" : "invalid" }, audio.status);
  try {
    const db = createAdminClient();
    const run = createVoiceTranscriptionBoundary({
      enabled: true,
      async authorize(scope, signal) {
        const lookup = await db.from("today_checkin_receipts").select("operation_id")
          .eq("user_id", scope.ownerId).eq("project_id", scope.projectId).eq("day_key", scope.dayKey).eq("operation_id", scope.taskId)
          .not("task_title", "is", null).in("outcome", outcomes).abortSignal(signal).maybeSingle();
        if (lookup.error) throw lookup.error;
        return lookup.data?.operation_id === scope.taskId ? scope : null;
      },
      async reserveOnce(scope, attemptId, duration, signal) {
        const { data, error } = await db.rpc("reserve_voice_reflection_pilot", {
          p_user: scope.ownerId, p_operation: attemptId, p_duration: duration,
        }).abortSignal(signal);
        if (error || typeof data !== "boolean") throw new Error("Could not reserve voice quota.");
        // Voice quota admits one attempt first (including replay fencing). Only
        // then reserve shared monthly spend; a denial never reaches transport.
        if (!data || signal.aborted) return false;
        return !provider.sharedBudget || await reserveOpenAIVoice(duration, signal);
      },
      transcribe: createVoiceOpenAITranscriber({ apiKey: provider.key, transport: fetch }),
    });
    const result = await run({
      requestedScope: { ownerId: user.userId, projectId, taskId: checkinId, dayKey },
      operationId, clip: { contentType: "audio/wav", bytes: audio.bytes }, signal: request.signal,
    });
    if (result.ok) return reply(result, 200);
    const statuses = { disabled: 404, invalid: 400, forbidden: 403, unavailable: 503, limited: 429, cancelled: 408, empty: 422 };
    return reply(result, statuses[result.code]);
  } catch {
    return reply({ ok: false, code: "unavailable" }, 503);
  }
}
