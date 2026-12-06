/**
 * Regression through the real fallback path: findLeads -> page read comes back empty -> the result stays a snippet (never page text)
 * -> check, tier, save for retry -> retry. Synthetic text, mocked search and reader; no network, no provider.
 */
import { describe, it, expect, vi } from "vitest";

const OPEN = "https://accrastaff.example/contact";
const SNIP = "https://osurecruit.example/";
const OPEN_TEXT = "Accra Staffing Ltd matches graduates with employers in Accra, Ghana, and charges employers a placement fee. Email hello@accrastaff.example to reach the team. ";
const SNIP_TEXT = "Osu Recruitment matches job seekers with employers in Accra, Ghana. Email info@osurecruit.example";

vi.mock("@/lib/ai-providers", () => ({
  callModelJSON: vi.fn(async (msgs: Array<{ role: string; content: string }>) => {
    const system = msgs.find((m) => m.role === "system")?.content ?? "";
    if (system.includes("plan web searches")) return { queries: ["recruiters Accra Ghana", "staffing agencies Ghana"], osm: [] };
    if (system.includes("decide which links")) return { open: [] };
    return { leads: [
      { name: "Accra Staffing Ltd", kind: "business", url: OPEN, where: "Accra, Ghana", why_fit: "Matches graduates with employers.", evidence: "matches graduates with employers in Accra, Ghana, and charges employers a placement fee", fit_proof: "matches graduates with employers in Accra, Ghana, and charges employers a placement fee", contact: { kind: "email", value: "hello@accrastaff.example" }, first_message: "Hello Accra Staffing, one question about how you place graduates." },
      { name: "Osu Recruitment", kind: "business", url: SNIP, where: "Accra, Ghana", why_fit: "Matches job seekers with employers.", evidence: "matches job seekers with employers in Accra, Ghana", fit_proof: "matches job seekers with employers in Accra, Ghana", contact: { kind: "email", value: "info@osurecruit.example" }, first_message: "Hello Osu Recruitment, one question about your candidates." },
    ] };
  }),
}));
vi.mock("@/lib/search", () => ({
  webSearch: vi.fn(async () => ({ provider: "serper", results: [
    { title: "Accra Staffing Ltd", url: OPEN, snippet: "Accra staffing agency", source_type: "web" },
    { title: "Osu Recruitment", url: SNIP, snippet: SNIP_TEXT, source_type: "web" },
  ] })),
  discussionSearch: vi.fn(async () => ({ provider: "serper", results: [] })),
}));
vi.mock("@/lib/leads/pageReader", async (orig) => ({
  ...(await orig<typeof import("@/lib/leads/pageReader")>()),
  readPageWithLinks: vi.fn(async (u: string) => (u === OPEN ? { text: OPEN_TEXT.repeat(2), links: [] } : { text: "", links: [] })), // the second page cannot be opened
  readPage: vi.fn(async () => ""),
}));
vi.mock("@/lib/leads/osm", () => ({ findPlaces: vi.fn(async () => []), overpassQuery: vi.fn(), parsePlaces: vi.fn() }));

import { findLeads, extractLeads, fromSaved, type LeadSink } from "@/lib/leads/engine";
import { canDraftOutreach, draftBlockedReason, directLeads } from "@/lib/leads/rank";

const input = { country: "Ghana", city: "Accra", customer: "talent matchers", problem: "Hard to find vetted candidates" };

describe("a failed page read falls back to a snippet, and a snippet is not a page", () => {
  it("keeps the unopened result out of pages, shows it as a prospect, and gives it no draft; the opened one keeps its draft", async () => {
    const sink: LeadSink = {};
    const run = await findLeads(input, Date.now() + 240_000, true, sink);
    const osu = run.leads.find((l) => l.name === "Osu Recruitment")!;
    const open = run.leads.find((l) => l.name === "Accra Staffing Ltd")!;

    expect(run.stats.pagesRead).toBe(1); // only the page that really opened
    expect(osu).toBeTruthy();
    expect(osu.source).toBe("snippet");
    expect(osu.location).toBe("confirmed"); // it may still be listed as a local prospect to verify...
    expect(osu.contact?.kind).toBe("none"); // ...but an email seen only in a snippet is not a verified route
    expect(canDraftOutreach(osu)).toBe(false); // ...with no draft and no Copy button
    expect(draftBlockedReason(osu)).toBe("snippet");

    expect(open.source).toBe("page"); // positive case: opened source, valid contact route
    expect(open.contact).toEqual({ kind: "email", value: "hello@accrastaff.example" });
    expect(open.tier).toBe("ready");
    expect(canDraftOutreach(open)).toBe(true);
    expect(directLeads(run.leads).length).toBe(2);

    // The saved material keeps the two apart.
    const saved = fromSaved(sink.material!);
    expect(saved.pages.map((p) => p.url)).toEqual([OPEN]);
    expect(saved.snippets.map((s) => s.url)).toContain(SNIP);

    // Retry from saved material gives the same answer.
    const again = await extractLeads(input, saved.pages, saved.places, saved.snippets);
    const osu2 = again.leads.find((l) => l.name === "Osu Recruitment")!;
    const open2 = again.leads.find((l) => l.name === "Accra Staffing Ltd")!;
    expect(osu2.source).toBe("snippet");
    expect(canDraftOutreach(osu2)).toBe(false);
    expect(open2.source).toBe("page");
    expect(canDraftOutreach(open2)).toBe(true);
  });

  it("a lead with no recorded source (unknown) gets no draft", () => {
    expect(draftBlockedReason({ tier: "ready", location: "confirmed", source: undefined })).toBe("snippet");
    expect(canDraftOutreach({ tier: "ready", location: "confirmed", source: undefined })).toBe(false);
  });
});
