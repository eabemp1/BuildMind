/**
 * Regression: PotentialOS, Ghana (talent matchers / agencies). Synthetic page text written for this test, modelled on the saved run
 * described in the handoff. It proves the checks, not what the live pages say today. No network, no provider.
 * The whole chain is run: place check, then source/contact/fit checks and tiering, then counts, then draft rules.
 */
import { describe, it, expect } from "vitest";
import { checkPlaces, thinReason } from "@/lib/leads/engine";
import { refineLeads, leadCounts, draftBlockedReason, canDraftOutreach, type Source } from "@/lib/leads/rank";
import { referralAsk } from "@/lib/leads/referral";
import type { Lead } from "@/lib/leads/validate";

const gh = { country: "Ghana", city: "Accra" };
const lead = (o: Partial<Lead> & { name: string; url: string }): Lead => ({ kind: "business", where: "Accra, Ghana", why_fit: "Matches talent to employers.", evidence: "", how_to_reach: "", first_message: "Hello, one question about how you place candidates.", ...o });

const TRU = "https://trustaffing.example/contact-us";
const PRO = "https://proresources.example/";
const CIHRM = "https://cihrmghana.example/";
const HUB = "https://accratalenthub.example/about";
const SNIP = "https://osurecruit.example/";
const NOMAIL = "https://kumasistaffing.example/";

const pages = [
  { url: TRU, title: "Tru Staffing", text: "Tru Staffing places candidates with employers across the country. 100 Market Street, San Francisco, CA 94105. Call (415) 555-0100." },
  { url: PRO, title: "Pro Resources", text: "Pro Resources recruits for growing firms. 5 Monument Circle, Indianapolis, Indiana. Call 317-555-0142." },
  { url: CIHRM, title: "CIHRM Ghana", text: "The Chartered Institute of Human Resource Management, Ghana, is a professional association with members in Accra, Ghana. Membership and events listing." },
  { url: HUB, title: "Accra Talent Hub", text: "Accra Talent Hub matches graduates with employers in Accra, Ghana, and charges employers a placement fee. Email hr@accratalenthub.example." },
  { url: NOMAIL, title: "Kumasi Staffing", text: "Kumasi Staffing matches artisans with building firms in Kumasi, Ghana. Visit our office on Adum Road." },
];
const snippets = [{ url: SNIP, title: "Osu Recruitment", snippet: "Osu Recruitment matches job seekers with employers in Accra, Ghana.", source_type: "web" as const }];
const sources: Source[] = [...pages.map((p) => ({ url: p.url, title: p.title, text: p.text, kind: "page" as const })), ...snippets.map((s) => ({ url: s.url, title: s.title, text: s.snippet, kind: "snippet" as const }))];

const raw: Lead[] = [
  lead({ name: "Tru Staffing", url: TRU, where: "Accra, Ghana", evidence: "Tru Staffing places candidates with employers across the country.", fit_proof: "Tru Staffing places candidates with employers across the country." }),
  lead({ name: "Pro Resources", url: PRO, where: "Ghana", evidence: "Pro Resources recruits for growing firms.", fit_proof: "Pro Resources recruits for growing firms." }),
  lead({ name: "CIHRM Ghana", kind: "association", url: CIHRM, evidence: "is a professional association with members in Accra, Ghana.", fit_proof: "" }),
  lead({ name: "Accra Talent Hub", url: HUB, evidence: "matches graduates with employers in Accra, Ghana, and charges employers a placement fee.", fit_proof: "matches graduates with employers in Accra, Ghana, and charges employers a placement fee.", claimed_contact: { kind: "email", value: "hr@accratalenthub.example" } }),
  lead({ name: "Osu Recruitment", url: SNIP, evidence: "matches job seekers with employers in Accra, Ghana.", fit_proof: "matches job seekers with employers in Accra, Ghana.", claimed_contact: { kind: "email", value: "info@osurecruit.example" } }),
  lead({ name: "Kumasi Staffing", url: NOMAIL, evidence: "matches artisans with building firms in Kumasi, Ghana.", fit_proof: "matches artisans with building firms in Kumasi, Ghana." }),
];

const placed = checkPlaces(raw, gh, pages, snippets, []);
const { leads } = refineLeads(placed.leads, sources);
const by = (n: string) => leads.find((l) => l.name === n);

describe("PotentialOS in Ghana, whole chain", () => {
  it("excludes Tru Staffing and Pro Resources even though the model wrote Ghana beside them", () => {
    expect(placed.rejected).toBe(2);
    expect(by("Tru Staffing")).toBeUndefined();
    expect(by("Pro Resources")).toBeUndefined();
  });

  it("keeps CIHRM Ghana as a referral only: it is not counted as a prospect, and gets only a neutral introduction request", () => {
    const c = by("CIHRM Ghana")!;
    expect(c.tier).toBe("referral");
    expect(c.location).toBe("confirmed");
    expect(canDraftOutreach(c)).toBe(false); // no sales draft
    const ask = referralAsk({ sourceName: c.name, customers: "talent matchers and small agencies", place: "Accra, Ghana" });
    expect(ask).toMatch(/point me to one member or organiser/);
    expect(ask).not.toMatch(/pilot|free|trial|offer|our product|buy|pay/i);
  });

  it("a local business is a local prospect to verify, never a verified buyer just because it is local", () => {
    const hub = by("Accra Talent Hub")!;
    expect(hub.location).toBe("confirmed");
    expect(hub.tier).toBe("ready");
    // The counts have no "verified buyer" bucket: local + fits + reachable is still only a prospect for the founder to verify.
    const counts = leadCounts(leads);
    expect(Object.keys(counts).sort()).toEqual(["direct", "referral", "unverified"]);
    expect(counts.direct).toBe(3); // Accra Talent Hub, Osu Recruitment (snippet), Kumasi Staffing: all local prospects, none a confirmed buyer
    expect(counts.referral).toBe(1);
    expect(counts.unverified).toBe(0);
  });

  it("shows or copies a draft only for a page that was read, in place, with a verified contact route", () => {
    expect(draftBlockedReason(by("Accra Talent Hub")!)).toBeNull();
    expect(canDraftOutreach(by("Accra Talent Hub")!)).toBe(true);
    const snip = by("Osu Recruitment")!;
    expect(snip.source).toBe("snippet");
    expect(draftBlockedReason(snip)).toBe("snippet"); // only a search snippet was read
    const noRoute = by("Kumasi Staffing")!;
    expect(noRoute.tier).toBe("no_contact");
    expect(draftBlockedReason(noRoute)).toBe("contact"); // no verified way to reach them
    expect(canDraftOutreach(noRoute)).toBe(false);
  });

  it("an unconfirmed place gets no draft either", () => {
    expect(draftBlockedReason({ tier: "ready", location: "unconfirmed", source: "page" })).toBe("place");
  });
});

describe("a search failure is not zero matches", () => {
  const base = { pagesRead: 0, places: 0, resultsFound: 0, proposed: 0 };
  it("every search failing says nothing was searched, and does not say there are no customers", () => {
    const why = thinReason(0, { ...base, searches: 3, searchFailed: 3 });
    expect(why).toMatch(/every search failed/);
    expect(why).toMatch(/says nothing about whether customers exist/);
  });
  it("searches that worked and found nothing say the searches returned nothing, not that they failed", () => {
    const why = thinReason(0, { ...base, searches: 3, searchFailed: 0 });
    expect(why).toMatch(/returned nothing/);
    expect(why).not.toMatch(/every search failed/);
  });
  it("some searches failing makes a thin result 'incomplete', not 'none exist'", () => {
    const why = thinReason(0, { ...base, resultsFound: 4, pagesRead: 3, searches: 4, searchFailed: 2 });
    expect(why).toMatch(/2 of 4 searches did not answer in time, so this check is incomplete/);
  });
});
