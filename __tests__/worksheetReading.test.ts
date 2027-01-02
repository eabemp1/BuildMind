import { describe, expect, it } from "vitest";
import { interpret, observations, type Fields } from "@/lib/preview/worksheetReading";

const growth = (reached: string, started: string, finished: string) =>
  interpret("Growth", { reached, started, finished });
const price = (cost: string, frequency: string, offer: string) =>
  interpret("Revenue", { cost, frequency, price: offer });

describe("worksheet readings", () => {
  it("never turns a blank into a known zero", () => {
    expect(growth("", "", "")).toMatch(/Enter/);
    expect(growth("0", "0", "0")).toMatchObject({ summary: expect.stringContaining("unavailable") });
    expect(price("1", "", "2")).toMatch(/Enter/);
  });
  it("rejects impossible or malformed counts", () => {
    for (const bad of ["1.5", "-1", "1e3", "3 ", "1000000", "abc"]) expect(typeof growth(bad, "1", "1")).toBe("string");
    expect(growth("3","4","1")).toMatch(/Started/);
    expect(growth("3","2","3")).toMatch(/Finished/);
  });
  it("changes course at the larger loss and reports ties honestly", () => {
    expect(growth("8","3","2")).toMatchObject({summary:"2 of 8 finished · 25%",next:expect.stringContaining("invitation")});
    expect(growth("8","7","2")).toMatchObject({next:expect.stringContaining("first pause")});
    expect(growth("8","5","2")).toMatchObject({reason:expect.stringContaining("equal")});
    expect(growth("8","8","8")).toMatchObject({next:expect.stringContaining("another small group")});
    expect(growth("999999","1","1")).toMatchObject({summary:expect.stringContaining("<0.1%")});
    expect(growth("999999","999999","999998")).toMatchObject({summary:expect.stringContaining(">99.9%")});
  });
  it("compares integer minor units and handles free, equal and unknown cost", () => {
    expect(price("0,1","3","0.30")).toMatchObject({reason:expect.stringContaining("Matching")});
    expect(price("2.25","10","20")).toMatchObject({summary:"Current monthly cost 22.50 · Proposed price 20.00"});
    expect(price("2","10","0")).toMatchObject({reason:expect.stringContaining("free trial")});
    expect(price("0","10","2")).toMatchObject({reason:expect.stringContaining("no measured")});
    for (const bad of ["1.999","-1","NaN","1,000.50","1e5",""]) expect(typeof price(bad,"3","10")).toBe("string");
  });
  it("maps all eleven observations and refuses an unrelated stage", () => {
    const actions = new Set<string>();
    for (const stage of Object.keys(observations) as Array<keyof typeof observations>) {
      expect(typeof interpret(stage, {})).toBe("string");
      for (const [finding] of observations[stage].choices) {
        const fields: Fields = { finding };
        const result = interpret(stage, fields);
        if (typeof result === "string") throw Error(result);
        expect(result.reason.length).toBeGreaterThan(25);
        actions.add(result.next);
      }
    }
    expect(actions.size).toBe(11);
    expect(typeof interpret("Idea",{finding:"Finished unaided"})).toBe("string");
  });
});
