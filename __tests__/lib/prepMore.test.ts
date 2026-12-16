import { describe, it, expect } from "vitest";
import { prepKindFor } from "@/lib/prep/kinds";
import { inferredBlock } from "@/lib/prep/context";
import { guardNotes, isBehaviour } from "@/lib/prep/notes";
import { groundedPrices } from "@/lib/prep/engine";
import { variantProblems, contentPrompt } from "@/lib/distribution/engine";

describe("routing for the new kinds", () => {
  it("detects pricing, launch, prospects and build work", () => {
    expect(prepKindFor("Decide what to charge for the Pro plan", null)).toBe("pricing_test");
    expect(prepKindFor("Test pricing with 3 founders", "pricing")).toBe("pricing_test");
    expect(prepKindFor("Launch on Show HN", null)).toBe("launch_plan");
    expect(prepKindFor("Prepare the Product Hunt launch", "publish")).toBe("launch_plan");
    expect(prepKindFor("Find 10 people who struggle with task planning", null)).toBe("prospects");
    expect(prepKindFor("Build the export button", null)).toBe("build_plan");
  });
  it("keeps earlier routes intact", () => {
    expect(prepKindFor("Rewrite the landing page headline", "build")).toBe("landing");
    expect(prepKindFor("Follow up with the launch partner by email", "follow_up")).toBe("outreach");
    expect(prepKindFor("Send an investor update with MRR", null)).toBe("investor_update");
  });
});

describe("inferred context", () => {
  const now = new Date("2026-10-19T12:00:00Z").getTime();
  it("summarises the founder's own record and nothing else", () => {
    const block = inferredBlock(
      [{ kind: "outreach", task_text: "DM 5 founders about task planning", status: "sent", outcome: "replied", created_at: "2026-10-17T10:00:00Z" }],
      [{ today_action: "Write the pricing page", outcome: "completed", created_at: "2026-10-18T09:00:00Z" }],
      now,
    );
    expect(block).toContain("Outreach drafts 2 days ago");
    expect(block).toContain("got a reply");
    expect(block).toContain("Write the pricing page");
    expect(block).toContain("Do not restate it as new facts");
  });
  it("carries what the founder actually told BuildMind, so a task cannot assume the opposite", () => {
    const block = inferredBlock([], [{ today_action: "DM a beta founder", outcome: "partial", created_at: "2026-10-16T20:00:00Z", what_tried: "I don't have beta users", blocker: null }], now, null, [{ task_text: "Send a DM to a paying beta founder", reason: "no_users", note: null, created_at: "2026-10-17T08:00:00Z" }]);
    expect(block).toContain("no users or beta users yet");
    expect(block).toContain("I don't have beta users");
  });
  it("is empty with no record, and notices unused drafts", () => {
    expect(inferredBlock([], [], now)).toBe("");
    const unused = Array.from({ length: 3 }, () => ({ kind: "post", task_text: "x", status: "prepared", outcome: null, created_at: "2026-10-18T10:00:00Z" }));
    expect(inferredBlock(unused, [], now)).toContain("never used");
  });
  it("is passed into content prompts", () => {
    const p = contentPrompt({ kind: "build_plan", task: "Build export", platform: "other", project: { name: "X", description: "", problem: "", targetUsers: "", stage: "" }, lessons: [], inferred: "WHAT BUILDMIND KNOWS marker" });
    expect(p).toContain("WHAT BUILDMIND KNOWS marker");
    expect(p).toContain("Smallest version");
  });
});

describe("launch titles", () => {
  it("rejects hype and long titles", () => {
    expect(variantProblems("launch_plan", "Show HN: A daily action planner for solo founders")).toEqual([]);
    expect(variantProblems("launch_plan", "The ultimate revolutionary planner!")).toContain("hype");
    expect(variantProblems("launch_plan", "x".repeat(120))).toContain("title too long");
  });
});

describe("interview notes", () => {
  const notes = [
    "Interviewee: Last month I paid for three different planners and quit all of them.",
    'Customer 2: "I would probably use something simpler if it existed."',
    "Participant A: “We tried a spreadsheet for two weeks.”",
  ].join("\n");
  it("keeps only quotes that are in the notes, and counts behaviour in code", () => {
    const r = guardNotes({
      themes: [
        { theme: "Tried and abandoned tools", quote: "Last month I paid for three different planners and quit all of them." },
        { theme: "Wants simplicity", quote: "I would probably use something simpler if it existed." },
        { theme: "Invented", quote: "I love this idea and would pay 50 dollars today" },
        { theme: "Spreadsheet", quote: "We tried a spreadsheet for two weeks." },
      ],
      surprise: "They paid for three tools.", nextQuestion: "What did you do the last time a planner failed you?",
    }, notes);
    expect(r.themes).toHaveLength(3);
    expect(r.themes.every(t => t.source === "interviewee")).toBe(true);
    expect(r.intervieweeQuoteCount).toBe(3);
    expect(r.behaviourCount).toBe(2);
    expect(r.opinionCount).toBe(1);
  });
  it("keeps the reproduced founder rehearsal as an unattributed note, never a quote or behaviour", () => {
    const rehearsal = "I switched tools last week because setup was too slow.";
    const result = guardNotes({
      themes: [{ theme: "Tool setup", quote: rehearsal, source: "interviewee" }],
      surprise: "A customer switched tools last week.",
    }, "A line I rehearsed as the founder, not said by a customer: " + rehearsal);
    expect(result.themes).toEqual([{ theme: "Tool setup", source: "founder_note", excerpt: rehearsal }]);
    expect(result.intervieweeQuoteCount).toBe(0);
    expect(result.behaviourCount).toBe(0);
    expect(result.opinionCount).toBe(0);
    expect(result.surprise).toBe("");
  });
  it("counts only the attributed quote when the same notes also contain a founder paraphrase", () => {
    const uncertain = "They paid for three similar tools last month.";
    const confirmed = "We tried a spreadsheet for two weeks.";
    const result = guardNotes({ themes: [
      { theme: "Founder report", quote: uncertain },
      { theme: "Spreadsheet", quote: confirmed },
    ] }, ['Founder: ' + uncertain, 'Interviewee: “' + confirmed + '”'].join("\n"));
    expect(result.themes.map(t => t.source)).toEqual(["founder_note", "interviewee"]);
    expect(result.intervieweeQuoteCount).toBe(1);
    expect(result.behaviourCount).toBe(1);
  });
  it("never promotes a dialogue example or duplicated, ambiguous wording", () => {
    const rehearsal = "I switched tools last week because setup was too slow.";
    const ambiguous = "I paid for three tools a month ago.";
    const result = guardNotes({ themes: [
      { theme: "Roleplay", quote: rehearsal },
      { theme: "Repeated line", quote: ambiguous },
    ] }, ["Founder rehearsal (not an interview):", "Customer: “" + rehearsal + "”", "", "Interviewee: “" + ambiguous + "”", "Founder: " + ambiguous].join("\n"));
    expect(result.themes).toEqual([
      { theme: "Roleplay", source: "founder_note", excerpt: rehearsal },
      { theme: "Repeated line", source: "founder_note", excerpt: ambiguous },
    ]);
    expect(result.behaviourCount).toBe(0);
  });
  it("keeps Markdown rehearsal dialogue out even when the heading is separated by a blank line", () => {
    const pretend = "I switched tools last week because setup was too slow.";
    const real = "We tried a spreadsheet for two weeks.";
    const result = guardNotes({ themes: [
      { theme: "Sample answer", excerpt: pretend },
      { theme: "Actual answer", excerpt: real },
    ] }, ["## Founder rehearsal", "", "Customer: “" + pretend + "”", "", "## Actual interview", "", "Customer: “" + real + "”"].join("\n"));
    expect(result.themes.map(t => t.source)).toEqual(["founder_note", "interviewee"]);
    expect(result.behaviourCount).toBe(1);
  });
  it("refuses a reworded quotation even from an explicitly labelled speaker", () => {
    const result = guardNotes({ themes: [
      { theme: "Altered wording", quote: "We tried a spreadsheet for about two weeks." },
      { theme: "Altered punctuation", quote: "We tried, a spreadsheet for two weeks." },
    ] }, "Interviewee: “We tried a spreadsheet for two weeks.”");
    expect(result.themes).toEqual([]);
    expect(result.behaviourCount).toBe(0);
  });
  it("classifies would-statements as not behaviour", () => {
    expect(isBehaviour("I would pay for that")).toBe(false);
    expect(isBehaviour("Yesterday I switched to a spreadsheet")).toBe(true);
  });
});

describe("pricing grounding", () => {
  const hits = [{ title: "Acme pricing", url: "https://acme.com/pricing", snippet: "Acme Pro costs $29 per month for teams." }];
  it("shows a price only if the cited source contains it", () => {
    const ok = groundedPrices({ others: [{ name: "Acme", price: "$29 per month", source: 1 }, { name: "Acme", price: "$99 per month", source: 1 }, { name: "Ghost", price: "$29", source: 1 }, { name: "Acme", price: "$29", source: 3 }] }, hits);
    expect(ok).toEqual([{ name: "Acme", price: "$29 per month", source: 1 }]);
  });
});
