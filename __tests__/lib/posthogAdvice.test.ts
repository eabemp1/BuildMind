import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postHogAdvice, loadPostHogAdvice } from "@/lib/integrations/posthogAdvice";

const NOW = new Date("2026-12-15T10:00:00Z");
const U = "cd012133-6700-4fe6-82ef-a6ad78642bf4";
const P = "7332689a-3bd3-417d-9248-1c756841c016";
const valid = { region:"us", posthogProjectId:"1234567", start:"2026-12-08", end:"2026-12-15", importedAt:"2026-12-15T09:00:00Z", pageviews:282, distinctPageviewIds:41 };
const req = (tableData: Record<string, unknown>) => {
  const calls: unknown[][] = [];
  const from = vi.fn((table: string) => {
    const q = {
      select: () => q,
      eq: (k:string,v:string) => { calls.push([table,k,v]); return q; },
      maybeSingle: async () => tableData[table],
    };
    return q;
  });
  return { calls, from, db: { from } as never };
};
beforeEach(() => vi.stubEnv("POSTHOG_SNAPSHOT_ENABLED","1"));
afterEach(() => vi.unstubAllEnvs());
describe("private, project-scoped PostHog advice", () => {
  it("gives only bounded traffic/capture context without ID or proof of market behavior", () => {
    const s = postHogAdvice({ ...valid, rawEvents:["PRIVATE"] }, NOW);
    expect(s).toContain("282 tracked pageviews");
    expect(s).toContain("2026-12-08");
    expect(s).toContain("may include preview and other hosts");
    expect(s).toContain("not unique people, signups, activation, conversions");
    expect(s).not.toMatch(/1234567|PRIVATE/);
    expect(postHogAdvice({...valid,pageviews:0,distinctPageviewIds:0}, NOW)).toMatch(/check the tracking setup/i);
  });
  it.each([
    {...valid, importedAt:"2026-12-10T09:00:00Z"},
    {...valid, importedAt:"2026-12-15T12:00:00Z"},
    {...valid, start:"2026-12-06", end:"2026-12-13"},
    {...valid, start:"2026-12-08", end:"2026-02-30"},
    {...valid, pageviews:"unknown"},
  ])("drops invalid and stale snapshots", v => expect(postHogAdvice(v, NOW)).toBe(""));
  it.each(["flag","missing owner","test mode","ownership outage","mode outage","simulated"] as const)("reads no analytics if %s", async why => {
    if (why === "flag") vi.stubEnv("POSTHOG_SNAPSHOT_ENABLED","0");
    const state = req({
      projects: why === "ownership outage" ? {error:{}} : {data: why==="missing owner"?null:{id:P,name:why==="simulated"?"A simulated product":"Book club"}},
      user_behavior_state: why==="mode outage"?{error:{}}:{data:{value:{on:why==="test mode"}}},
    });
    expect(await loadPostHogAdvice(state.db,U,P,NOW)).toBe("");
    expect(state.from).not.toHaveBeenCalledWith("posthog_project_snapshots");
  });
  it("queries only the requested owned project and owner, including when another project has data", async () => {
    const state = req({projects:{data:{id:P,name:"Books"}},user_behavior_state:{data:null},posthog_project_snapshots:{data:{snapshot:valid}}});
    expect(await loadPostHogAdvice(state.db,U,P,NOW)).toContain("282 tracked pageviews");
    expect(state.calls).toContainEqual(["projects","user_id",U]);
    expect(state.calls).toContainEqual(["projects","id",P]);
    expect(state.calls).toContainEqual(["posthog_project_snapshots","project_id",P]);
    expect(state.calls).toContainEqual(["posthog_project_snapshots","user_id",U]);
  });
});
