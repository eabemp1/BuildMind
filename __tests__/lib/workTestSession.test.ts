import { describe, it, expect } from "vitest";
import { EMPTY_TEST_SESSION, summarizeTestSession, testSessionReport } from "@/lib/work/testSession";

describe("private Work test measurement", () => {
  it("distinguishes unreported from a measured zero and avoids division by zero", () => {
    expect(summarizeTestSession(EMPTY_TEST_SESSION)).toMatchObject({ attempts: null, outcomes: null, rate: null, canExport: false });
    expect(summarizeTestSession({ ...EMPTY_TEST_SESSION, attempts: "0", outcomes: "0" })).toMatchObject({ attempts: 0, outcomes: 0, rate: null, canExport: true });
    expect(summarizeTestSession({ ...EMPTY_TEST_SESSION, attempts: "5", outcomes: "0" })).toMatchObject({ rate: "0.0", canExport: true });
    expect(summarizeTestSession({ ...EMPTY_TEST_SESSION, attempts: "5" })).toMatchObject({ outcomes: null, rate: null, canExport: true });
  });
  it.each([["", "1"], ["3", "4"], ["-1", ""], ["3.5", "1"], ["1e3", "1"], ["99999999", "1"]])("rejects invalid counts %s and %s", (attempts, outcomes) => {
    const session = { attempts, outcomes, observation: "some notes" };
    expect(summarizeTestSession(session)).toMatchObject({ canExport: false, rate: null });
    expect(testSessionReport("Test", "draft", "Cedar", session)).toBeNull();
  });
  it("exports the unchanged plan plus explicit founder-reported counts and observations", () => {
    const report = testSessionReport("Growth test", "Action: Contact five consenting founders.\nWhat to record: Replies.", "Cedar", { attempts: "5", outcomes: "2", observation: "Two replied; one asked for a demo." })!;
    expect(report).toContain("Project: Cedar");
    expect(report).toContain("Action: Contact five consenting founders.");
    expect(report).toContain("Observed proportion: 40.0%");
    expect(report).toContain("Two replied; one asked for a demo.");
    expect(report).toContain("not independently verified");
  });
  it("permits a qualitative observation with no numerical result", () => {
    const report = testSessionReport("Test", "Action: Check signup", null, { ...EMPTY_TEST_SESSION, observation: "Signup was blocked." })!;
    expect(report).toContain("Attempts: Not recorded");
    expect(report).toContain("Observed proportion: Not calculated");
    expect(report).toContain("Signup was blocked.");
  });
});
