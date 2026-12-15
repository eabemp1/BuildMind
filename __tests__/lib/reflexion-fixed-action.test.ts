import { describe, it, expect, vi } from "vitest";

const h = vi.hoisted(() => ({ prompts: [] as string[] }));
vi.mock("@/lib/ai-providers", () => ({
  callModelJSON: async (msgs: Array<{ content: string }>) => { h.prompts.push(msgs[0].content); return { risk: "Nobody has said they would switch.", action: "Write a landing page" }; },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { generateMorningBriefing } from "@/lib/reflexion";

const ctx = { stage: "Idea", momentumScore: 50, avoidanceSignals: [], topicsRepeated: [], projectStage: "Idea" } as never;

describe("generateMorningBriefing with Today's task already chosen", () => {
  it("reports that task unchanged and tells the model not to propose another", async () => {
    const r = await generateMorningBriefing({ ...(ctx as object), fixedAction: "Interview three people about their current workarounds" } as never);
    expect(r.action).toBe("Interview three people about their current workarounds");
    expect(h.prompts.at(-1)).toContain("TODAY'S TASK");
  });
  it("includes bounded Work context once when recommending, without treating a pilot as a win", async () => {
    const workOutcomeBlock = "CONFIRMED WORK: They agreed to an unpaid pilot; this is not revenue.";
    const r = await generateMorningBriefing({ ...(ctx as object), workOutcomeBlock } as never);
    expect(h.prompts.at(-1)?.split(workOutcomeBlock)).toHaveLength(2);
    expect(r.win).toBe("");
  });
  it("without one, the briefing writes its own action as before", async () => {
    const r = await generateMorningBriefing(ctx);
    expect(r.action).toBe("Write a landing page");
  });
});
