import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";
import { buildTodayPersonalisationContext } from "@/lib/todayPersonalisationContext";
const f = vi.hoisted(() => ({db:null as unknown as FakeDb,enabled:true,live:true,test:false}));
vi.mock("@/lib/supabase/admin", () => ({createAdminClient:()=>({
  from(table: string) {
    // These three fixture tables are irrelevant to the experiment block.
    // Existing FakeDb does not implement the legacy log's .or() or milestone .neq().
    const q = f.db.from(table);
    return Object.assign(q, { or: () => q, neq: () => q });
  },
})}));
vi.mock("@/app/api/ai/_planCheck", () => ({getRouteUser:async()=>({userId:"u"})}));
vi.mock("@/lib/projectFacts", () => ({factsBlock:()=>"",loadFacts:async()=>[]}));
vi.mock("@/lib/testMode", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/testMode")>(),
  testModeRule: () => "",
  loadTestMode: async () => f.test,
}));
vi.mock("@/lib/constraints", () => ({constraintsRule:()=>"",loadConstraints:async()=>[]}));
vi.mock("@/lib/radar/store", () => ({radarPromptBlock:async()=>""}));
vi.mock("@/lib/work/outcomeServer", () => ({
  loadWorkOutcomePrompt:async()=>"",workOutcomeTodayEnabledFor:()=>f.enabled,
  checkLiveWorkProject:async()=>f.live?{state:"live"}:{state:"inactive"},
}));
const t = (hours: number) => new Date(Date.now()-hours*3600000).toISOString();

describe("Today experiment context admission", () => {
  beforeEach(() => {
    f.enabled=true;f.live=true;f.test=false;
    f.db=new FakeDb({
      // Exercise the real event route's owned-project mode lookup, independently
      // of the mocked Today read guard.
      projects:[{id:"p",user_id:"u",name:"Bookings for local shops",description:"Simple appointment scheduling"}],
      milestones:[{id:"m",user_id:"u",project_id:"p",title:"First validated buyer",status:"in_progress"}],
      customer_experiments:[{id:"e",user_id:"u",project_id:"p",milestone_id:"m",status:"decided",decision:"change_message",goal:"Find first buyer",updated_at:t(2)}],
      experiment_events:[{id:"decline",experiment_id:"e",user_id:"u",who:"fixture",kind:"declined",created_at:t(4)}],
    });
  });
  const facts = (project="p") => buildTodayPersonalisationContext("u",project).then(c=>c.factsBlock);
  it("includes a real scoped decision and omits it for a different project",async()=>{
    expect(await facts()).toContain("different message");
    expect(await facts("other")).not.toContain("different message");
  });
  it("keeps the existing pilot off, respects test mode, rejects ambiguous milestones",async()=>{
    f.enabled=false; expect(await facts()).not.toContain("different message");
    f.enabled=true; f.test=true; expect(await facts()).not.toContain("different message");
    f.test=false; f.live=false; expect(await facts()).not.toContain("different message");
    f.live=true; f.db.rows("milestones").push({id:"other",user_id:"u",project_id:"p",status:"in_progress"});
    expect(await facts()).not.toContain("different message");
  });
  it("stops a withdrawn receipt from shaping Today",async()=>{
    expect(await facts()).toContain("different message");
    f.db.rows("experiment_events").push({id:"retract",experiment_id:"e",user_id:"u",kind:"retracted",corrects_id:"decline",created_at:t(1)});
    expect(await facts()).not.toContain("different message");
  });
  it("admits a newer agreed pilot after the real event route saves it", async () => {
    const { POST, DELETE } = await import("@/app/api/experiments/events/route");
    const experimentId = "10000000-0000-4000-8000-000000000001";
    const experiment = f.db.rows("customer_experiments")[0];
    experiment.id = experimentId;
    f.db.rows("experiment_events")[0].experiment_id = experimentId;
    const decidedAt = experiment.updated_at;
    expect(await facts()).toContain("different message");

    const response = await POST(new Request("https://example.invalid/api/experiments/events", {
      method: "POST", body: JSON.stringify({ experimentId, who: "New fictional founder", kind: "pilot_agreed" }),
    }));
    expect(response.status).toBe(200);
    expect(experiment).toMatchObject({ status: "decided", decision: "change_message", updated_at: decidedAt });
    const after = await facts();
    expect(after).toContain("confirm a start date and one measurable success criterion");
    expect(after).not.toContain("different message");
    const { event: pilot } = await response.json();
    expect(pilot).toMatchObject({ experiment_id: experimentId, synthetic: false });
    const correction = await POST(new Request("https://example.invalid/api/experiments/events", {
      method: "POST", body: JSON.stringify({
        experimentId, who: pilot.who, kind: "replied", correctsId: pilot.id,
      }),
    }));
    expect(correction.status).toBe(200);
    expect(await facts()).toContain("Use the recorded customer response");
    expect(await facts()).not.toContain("confirm a start date");
    const { event: corrected } = await correction.json();
    const withdraw = await DELETE(new Request("https://example.invalid/api/experiments/events", {
      method: "DELETE", body: JSON.stringify({ id: corrected.id }),
    }));
    expect(withdraw.status).toBe(200);
    expect(await facts()).toContain("different message");
    expect(await facts()).not.toContain("confirm a start date");
    expect(experiment).toMatchObject({ status: "decided", decision: "change_message", updated_at: decidedAt });
  });

  it("does not save a pilot against a project owned by someone else", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    const experimentId = "10000000-0000-4000-8000-000000000003";
    f.db.rows("customer_experiments")[0].id = experimentId;
    f.db.rows("projects")[0].user_id = "different-owner";
    const before = [...f.db.rows("experiment_events")];

    const response = await POST(new Request("https://example.invalid/api/experiments/events", {
      method: "POST", body: JSON.stringify({ experimentId, who: "New founder", kind: "pilot_agreed" }),
    }));
    expect(response.status).toBe(503);
    expect(f.db.rows("experiment_events")).toEqual(before);
  });

  it("still refreshes the activity time of a running experiment", async () => {
    const { POST } = await import("@/app/api/experiments/events/route");
    const experimentId = "10000000-0000-4000-8000-000000000002";
    const experiment = f.db.rows("customer_experiments")[0];
    experiment.id = experimentId;
    experiment.status = "running";
    const previous = String(experiment.updated_at);
    const response = await POST(new Request("https://example.invalid/api/experiments/events", {
      method: "POST", body: JSON.stringify({ experimentId, who: "Another fictional founder", kind: "sent" }),
    }));
    expect(response.status).toBe(200);
    expect(String(experiment.updated_at) > previous).toBe(true);
  });

});
