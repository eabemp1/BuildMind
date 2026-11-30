import { describe, it, expect, vi, beforeEach } from "vitest";

const calls: Array<{ maxTokens?: number }> = [];
let replies: Array<unknown | Error> = [];
vi.mock("@/lib/ai-providers", () => ({
  callModelJSON: vi.fn(async (_m: unknown, o: { maxTokens?: number }) => {
    calls.push({ maxTokens: o.maxTokens });
    const r = replies.shift();
    if (r instanceof Error) throw r;
    return r;
  }),
  callModel: vi.fn(),
}));

import { draftContent, expectsVariants, type ContentCtx } from "@/lib/distribution/engine";

const ctx = (kind: ContentCtx["kind"]): ContentCtx => ({
  kind, task: "Write the QueuePilot landing page headline and intro", platform: "other", lessons: [],
  project: { name: "QueuePilot", description: "Queue software for bike repair shops", problem: "Shops lose track of repair jobs", targetUsers: "bike repair shops" } as ContentCtx["project"],
});
const good = { title: "Landing copy", summary: "s", variants: [{ label: "A", text: "Keep every bike repair on track. QueuePilot gives your shop one queue, so no job gets lost." }], sections: [{ heading: "Notes", bullets: ["Lead with the lost-job pain."] }] };

beforeEach(() => { calls.length = 0; replies = []; });

describe("draftContent", () => {
  it("retries once with more room after a failed or cut-off reply, and returns the full draft", async () => {
    replies = [new Error("callModelJSON: failed to parse provider response as JSON"), good];
    const r = await draftContent(ctx("landing"));
    expect(calls.map((c) => c.maxTokens)).toEqual([2200, 3200]);
    expect(r?.variants.length).toBe(1);
    expect(r?.degraded).toBeUndefined();
  });
  it("retries when every draft was filtered out, instead of keeping notes without the draft", async () => {
    const noMeta = { ...good, variants: [{ label: "A", text: "A long block of SEO prose with no title or meta line." }] };
    const seo = { ...good, variants: [{ label: "A", text: "Title: Bike repair queue software\nMeta: One queue for every repair job, so your shop never loses a bike." }] };
    replies = [noMeta, seo];
    const r = await draftContent(ctx("seo"));
    expect(calls.length).toBe(2);
    expect(r?.variants.length).toBe(1);
  });
  it("if the draft is still missing after the retry, it says so rather than looking finished", async () => {
    const none = { ...good, variants: [] };
    replies = [none, none];
    const r = await draftContent(ctx("landing"));
    expect(r?.degraded).toBe(true);
    expect(r?.sections.length).toBeGreaterThan(0);
  });
  it("gives up with null after two failed calls", async () => {
    replies = [new Error("x"), new Error("y")];
    expect(await draftContent(ctx("landing"))).toBeNull();
    expect(calls.length).toBe(2);
  });
  it("plan kinds are sections only and are not retried for lacking variants", async () => {
    replies = [{ title: "Plan", summary: "s", variants: [], sections: [{ heading: "First move", body: "Open the editor." }] }];
    const r = await draftContent(ctx("action_plan"));
    expect(calls.length).toBe(1);
    expect(r?.degraded).toBeUndefined();
    expect(expectsVariants("action_plan")).toBe(false);
    expect(expectsVariants("landing")).toBe(true);
  });
});
