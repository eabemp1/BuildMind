import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeVoiceWav } from "@/lib/voiceClipNormalize";
const x = vi.hoisted(() => ({ auth: vi.fn(), from: vi.fn(), rpc: vi.fn(), provider: vi.fn() }));
vi.mock("@/app/api/ai/_planCheck", () => ({ getRouteUser: x.auth }));
vi.mock("@/app/api/ai/_utils", () => ({ hasAdminEnv: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: x.from, rpc: x.rpc }) }));
vi.mock("@/lib/voiceOpenAITranscription", () => ({ createVoiceOpenAITranscriber: () => x.provider }));
import { POST } from "@/app/api/reflections/voice/route";

const OWNER = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";
const CHECKIN = "33333333-3333-4333-8333-333333333333";
const ATTEMPT = "44444444-4444-4444-8444-444444444444";
const DAY = "2026-12-11";
const built = (body: BodyInit = encodeVoiceWav(new Float32Array(160))) => new Request("http://localhost/api/reflections/voice", {
  method: "POST", body,
  headers: { "Content-Type": "audio/wav", "X-Voice-Project": PROJECT, "X-Voice-Checkin": CHECKIN, "X-Voice-Day": DAY, "X-Voice-Attempt": ATTEMPT },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VOICE_REFLECTION_PILOT", "1");
  vi.stubEnv("VOICE_REFLECTION_PILOT_USERS", OWNER);
  vi.stubEnv("VOICE_REFLECTION_OPENAI_KEY", "synthetic-key");
  x.auth.mockResolvedValue({ userId: OWNER });
  x.rpc.mockReturnValue({ abortSignal: async () => ({ data: true, error: null }) });
  x.provider.mockResolvedValue("I did not get a reply.");
});

function checkin(data: { operation_id: string } | null) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({ data, error: null }),
  };
  x.from.mockReturnValue(query);
  return query;
}

describe("voice reflection pilot endpoint", () => {
  it("is disabled by default or for a user outside the explicit pilot", async () => {
    vi.stubEnv("VOICE_REFLECTION_PILOT", "0");
    expect((await POST(built())).status).toBe(404);
    expect(x.auth).not.toHaveBeenCalled();
    vi.stubEnv("VOICE_REFLECTION_PILOT", "1");
    x.auth.mockResolvedValue({ userId: PROJECT });
    expect((await POST(built())).status).toBe(404);
    expect(x.from).not.toHaveBeenCalled();
    expect(x.provider).not.toHaveBeenCalled();
  });
  it("does not reserve or call audio services if ownership or the WAV fails", async () => {
    checkin(null);
    expect((await POST(built())).status).toBe(403);
    expect((await POST(built(new Blob(["not-a-wave"])))).status).toBe(400);
    expect(x.rpc).not.toHaveBeenCalled();
    expect(x.provider).not.toHaveBeenCalled();
  });
  it("binds the exact signed-in checkin, reserves once, and returns transcript only", async () => {
    const source = checkin({ operation_id: CHECKIN });
    const res = await POST(built());
    expect(await res.json()).toEqual({ ok: true, transcript: "I did not get a reply." });
    expect(source.eq.mock.calls).toEqual([["user_id", OWNER], ["project_id", PROJECT], ["day_key", DAY], ["operation_id", CHECKIN]]);
    expect(x.rpc).toHaveBeenCalledTimes(1);
    expect(x.rpc).toHaveBeenCalledWith("reserve_voice_reflection_pilot", { p_user: OWNER, p_operation: ATTEMPT, p_duration: 10 });
    expect(x.provider).toHaveBeenCalledTimes(1);
  });
  it("stops before transcription if the budget refuses the attempt", async () => {
    checkin({ operation_id: CHECKIN });
    x.rpc.mockReturnValue({ abortSignal: async () => ({ data: false, error: null }) });
    expect((await POST(built())).status).toBe(429);
    expect(x.provider).not.toHaveBeenCalled();
  });
});
