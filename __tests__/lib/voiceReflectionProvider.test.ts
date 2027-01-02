import { describe, it, expect } from "vitest";
import { resolveVoiceReflectionProvider } from "@/lib/server/voiceReflectionProvider";

const owner = "11111111-1111-4111-8111-111111111111";
const shared = { VOICE_REFLECTION_PILOT:"1", VOICE_REFLECTION_PILOT_USERS:owner, VOICE_REFLECTION_USE_PRIMARY_KEY:"1", OPENAI_API_KEY:"fixture-primary", OPENAI_FIRST:"on", OPENAI_MONTHLY_BUDGET_CENTS:"20000" };
describe("explicit single-owner voice provider selection", () => {
  it("is off by default and never implicitly uses the primary key", () => {
    expect(resolveVoiceReflectionProvider({})).toBeNull();
    expect(resolveVoiceReflectionProvider({...shared, VOICE_REFLECTION_PILOT:"0"})).toBeNull();
    expect(resolveVoiceReflectionProvider({...shared, VOICE_REFLECTION_USE_PRIMARY_KEY:"0"})).toBeNull();
  });
  it("uses the existing primary key under the shared budget only", () => {
    expect(resolveVoiceReflectionProvider(shared)).toEqual({key:"fixture-primary",sharedBudget:true});
    for (const invalid of [
      {VOICE_REFLECTION_PILOT_USERS:owner+","+owner}, {VOICE_REFLECTION_PILOT_USERS:"not-a-uuid"},
      {OPENAI_FIRST:"off"}, {OPENAI_API_KEY:""}, {OPENAI_MONTHLY_BUDGET_CENTS:"0"},
      {OPENAI_MONTHLY_BUDGET_CENTS:"20001"}, {VOICE_REFLECTION_OPENAI_KEY:"fixture-dedicated"},
    ]) expect(resolveVoiceReflectionProvider({...shared,...invalid})).toBeNull();
  });
  it("keeps a truly separate credential path, but rejects a copied primary key", () => {
    expect(resolveVoiceReflectionProvider({...shared,VOICE_REFLECTION_USE_PRIMARY_KEY:"0",VOICE_REFLECTION_OPENAI_KEY:"fixture-dedicated"})).toEqual({key:"fixture-dedicated",sharedBudget:false});
    expect(resolveVoiceReflectionProvider({...shared,VOICE_REFLECTION_USE_PRIMARY_KEY:"0",VOICE_REFLECTION_OPENAI_KEY:"fixture-primary"})).toBeNull();
  });
});
