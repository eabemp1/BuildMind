import { describe, it, expect } from "vitest";
import { timeLabel } from "@/lib/today/minutes";
import { buildTodayActionCacheFromBriefing } from "@/lib/todayActionCache";
import { resultNoteKey } from "@/lib/today/resultNoteKey";
import { claimLinks } from "@/lib/break/claimLinks";
import { parseSuggestedMinutes } from "@/lib/todayFocus";

describe("one time for the task", () => {
  it("a stated time wins, a range becomes its low end, nothing usable gets the default", () => {
    expect(timeLabel("Message 3 bike shops in 20 minutes.", "30-60 minutes")).toBe("20 min");
    expect(timeLabel("Message 3 bike shops.", "30-60 minutes")).toBe("30 min");
    expect(timeLabel("Message 3 bike shops.", "1 hour")).toBe("60 min");
    expect(timeLabel("Message 3 bike shops.", undefined)).toBe("20 min");
  });
  it("the briefing's cached action no longer says 30-60 minutes for a 20-minute task", () => {
    const c = buildTodayActionCacheFromBriefing({ briefing: { action: "Message three bike shops in 20 minutes." }, project: { name: "QueuePilot" } as never, stage: "Idea" });
    expect(c.data.time).toBe("20 min");
    expect(parseSuggestedMinutes(c.data.time)).toBe(20); // the focus timer reads the same number
  });
});

describe("result note", () => {
  it("is kept per task and project", () => {
    const a = resultNoteKey("Message three bike shops.", "p1");
    expect(a).toBe(resultNoteKey("  message three   bike shops. ", "p1"));
    expect(a).not.toBe(resultNoteKey("Message three bike shops.", "p2"));
    expect(a).not.toBe(resultNoteKey("Message three bike shops.", null));
  });
});

describe("claim links", () => {
  it("uses a url in the source, or the page of a competitor it names", () => {
    expect(claimLinks("Rivals charge £35", "Search: https://acme.com/pricing.", [])).toEqual([{ url: "https://acme.com/pricing", label: "acme.com" }]);
    expect(claimLinks("Acme charges £35", "web search", [{ name: "Acme", url: "https://acme.com" }])[0].url).toBe("https://acme.com");
  });
  it("returns nothing when there is nothing to open", () => {
    expect(claimLinks("Shops want this", "Tavily search, Squarespace, Calendly", [])).toEqual([]);
  });
});
