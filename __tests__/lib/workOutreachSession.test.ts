import { describe, it, expect } from "vitest";
import { EMPTY_OUTREACH_SESSION, outreachSessionReport, summarizeOutreachSession } from "@/lib/work/outreachSession";

describe("outreach session aggregates", () => {
  it("distinguishes not recorded from actual zero and prevents division by zero", () => {
    expect(outreachSessionReport("Test", EMPTY_OUTREACH_SESSION)).toBeNull();
    const zero = {...EMPTY_OUTREACH_SESSION, contacted:"0", replied:"0", agreed:"0"};
    expect(summarizeOutreachSession(zero).replyRate).toBeNull();
    const text = outreachSessionReport("Test", zero)!;
    expect(text).toContain("Contacted: 0");
    expect(text).toContain("Reported reply rate: Not calculated");
    const unknown = outreachSessionReport("Test", {...EMPTY_OUTREACH_SESSION, observation:"No response window confirmed"})!;
    expect(unknown).toContain("Contacted: Not recorded");
    expect(unknown).toContain("not independently verified");
  });
  it("checks subset consistency, accepts partial observations, never makes up missing counts", () => {
    for (const fields of [{contacted:"3", replied:"4"}, {replied:"1", agreed:"2"}, {contacted:"2", agreed:"3"}, {contacted:"1.5"}, {agreed:"-1"}, {replied:"10000000"}]) {
      const form = { ...EMPTY_OUTREACH_SESSION, ...fields };
      expect(summarizeOutreachSession(form).error).not.toBe("");
      expect(outreachSessionReport("Test",form)).toBeNull();
    }
    const partial = summarizeOutreachSession({...EMPTY_OUTREACH_SESSION, replied:"2"});
    expect(partial.replyRate).toBeNull();
    expect(partial.canExport).toBe(true);
  });
  it("recommends different next actions from actual reports, not fictional results", () => {
    const result = (contacted:string,replied:string,agreed:string) => summarizeOutreachSession({...EMPTY_OUTREACH_SESSION,contacted,replied,agreed});
    expect(result("5","0","0").nextStep).toMatch(/response window/);
    expect(result("5","3","0").nextStep).toMatch(/review what people said/i);
    expect(result("5","3","1").nextStep).toMatch(/people who actually agreed/);
    expect(result("5","3","").nextStep).toMatch(/record whether/);
    expect(result("5","3","1").replyRate).toBe("60.0");
    expect(outreachSessionReport("Real draft", {...EMPTY_OUTREACH_SESSION,contacted:"5",replied:"3",agreed:"1",observation:"<literal> 你好"})).toContain("<literal> 你好");
  });
});
