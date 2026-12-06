import { describe, it, expect } from "vitest";
import { checkPlaces, thinReason } from "@/lib/leads/engine";
import { directLeads, leadCounts, unverifiedLeads } from "@/lib/leads/rank";
import type { Lead } from "@/lib/leads/validate";

/**
 * Deterministic geography fixtures (FC01). Page text below is paraphrased from the public pages named in the handoff; no network, no provider.
 * What the MODEL wrote about a lead ("where", "evidence") must never confirm its place: only the lead's own source can.
 */
const gh = { country: "Ghana", city: "Accra" };
const lead = (o: Partial<Lead>): Lead => ({ name: "X", kind: "business", where: "", url: "https://x.example/", why_fit: "fits", evidence: "e", how_to_reach: "", first_message: "m", ...o });
const page = (url: string, text: string, title = "") => ({ url, title, text });

describe("FC01: saved PotentialOS Ghana run", () => {
  const tru = lead({ name: "Tru Staffing", url: "https://trustaffing.example/contact-us", where: "Accra, Ghana", evidence: "Staffing partners across Ghana" }); // the model wrote Ghana
  const pro = lead({ name: "Pro Resources", url: "https://proresources.example/", where: "Ghana", evidence: "Recruiting for Ghana employers" });
  const cihrm = lead({ name: "CIHRM Ghana", url: "https://cihrmghana.example/", kind: "association", where: "Accra, Ghana" });
  const pages = [
    page(tru.url, "Tru Staffing, 100 Market Street, San Francisco, CA 94105. Call (415) 555-0100. Contact us."),
    page(pro.url, "Pro Resources, 5 Monument Circle, Indianapolis, Indiana. Call 317-555-0142."),
    page(cihrm.url, "Chartered Institute of Human Resource Management, Ghana. Accra, Ghana. Membership and events."),
  ];
  it("rejects the two US firms even though the model wrote Ghana next to them; keeps CIHRM Ghana", () => {
    const r = checkPlaces([tru, pro, cihrm], gh, pages, [], []);
    expect(r.rejected).toBe(2);
    expect(r.leads.map((l) => l.name)).toEqual(["CIHRM Ghana"]);
    expect(r.leads[0].location).toBe("confirmed");
  });
  it("the replay with the generated location removed gives the same answer (it never depended on it)", () => {
    const bare = [tru, pro, cihrm].map((l) => ({ ...l, where: "", evidence: "" }));
    expect(checkPlaces(bare, gh, pages, [], []).leads.map((l) => l.name)).toEqual(["CIHRM Ghana"]);
  });
  it("CIHRM is a referral: zero direct buyers, and the reason says so instead of 'no valid quote'", () => {
    const kept = checkPlaces([cihrm], gh, pages, [], []).leads.map((l) => ({ ...l, tier: "referral" as const }));
    const counts = leadCounts(kept);
    expect(counts).toEqual({ direct: 0, unverified: 0, referral: 1 });
    const why = thinReason(0, { resultsFound: 8, pagesRead: 5, places: 0, proposed: 3, dropped: 0, wrongPlace: 2, ...counts, place: "Accra, Ghana", customer: "talent matchers" });
    expect(why).toContain("No local prospect to verify in Accra, Ghana");
    expect(why).toContain("1 referral source");
    expect(why).toContain("2 suggestions were rejected because their page shows another country");
    expect(why).not.toMatch(/no link and a quoted fact/);
  });
});

describe("FC01: headquarters is not the served market", () => {
  it("Sizanid: an Atlanta head office with an Accra operation passes the Ghana gate, flagged as headquartered elsewhere, and is not promoted to a buyer by that alone", () => {
    const l = lead({ name: "Sizanid Staffing", url: "https://sizanid.example/locations" });
    const r = checkPlaces([l], gh, [page(l.url, "Offices: Headquarters, 3340 Peachtree Rd, Atlanta, GA 30326. Accra, Ghana office: Ring Road Central.")], [], []);
    expect(r.leads[0].location).toBe("confirmed");
    expect(r.leads[0].hq_elsewhere).toBe(true);
    // Role is separate: a confirmed place with no proof of fit stays a referral.
    expect(directLeads([{ ...r.leads[0], tier: "referral" }])).toHaveLength(0);
  });
});

describe("FC01: same-name places and unknown geography", () => {
  const uk = { country: "United Kingdom", city: "Bristol" };
  const ukShop = lead({ name: "Bike Workshop", url: "https://bikeworkshop.example/service" });
  const tnShop = lead({ name: "Just Ride Bikes", url: "https://justridebikes.example/" });
  const pages = [
    page(ukShop.url, "Bike Workshop. 22 Gloucester Road, Bristol BS7 8AE. Services and prices."), // no country named
    page(tnShop.url, "Just Ride Bikes, Bristol, Tennessee. 423-555-0101. Visit our shop."),
  ];
  it("Bristol UK vs Bristol Tennessee: the Tennessee shop is rejected; the UK shop is NOT 'confirmed' by its city name alone", () => {
    const r = checkPlaces([ukShop, tnShop], uk, pages, [], []);
    expect(r.rejected).toBe(1);
    expect(r.leads.map((l) => l.name)).toEqual(["Bike Workshop"]);
    expect(r.leads[0].location).toBe("unconfirmed");
  });
  it("a lead that is unconfirmed is counted as unverified, never as a local prospect", () => {
    const kept = checkPlaces([ukShop], uk, pages, [], []).leads.map((l) => ({ ...l, tier: "ready" as const }));
    expect(directLeads(kept)).toHaveLength(0);
    expect(unverifiedLeads(kept)).toHaveLength(1);
    expect(leadCounts(kept)).toEqual({ direct: 0, unverified: 1, referral: 0 });
  });
  it("a genuinely Ghana-serving foreign-named firm with the country on its page is a confirmed place", () => {
    const l = lead({ name: "Meridian Talent", url: "https://meridian.example/" });
    const r = checkPlaces([l], gh, [page(l.url, "Meridian Talent Partners London. We run recruitment operations in Accra, Ghana.")], [], []);
    expect(r.leads[0].location).toBe("confirmed");
  });
  it("two namesakes: the one whose page shows another country is dropped, the right one kept", () => {
    const a = lead({ name: "Acme Staffing", url: "https://acme-gh.example/" });
    const b = lead({ name: "Acme Staffing", url: "https://acme-us.example/" });
    const r = checkPlaces([a, b], gh, [page(a.url, "Acme Staffing, Accra, Ghana"), page(b.url, "Acme Staffing, Austin, TX 78701. (512) 555-0100")], [], []);
    expect(r.leads.map((l) => l.url)).toEqual([a.url]);
  });
  it("a search that legitimately returns nothing says what happened, not that customers do not exist", () => {
    expect(thinReason(0, { resultsFound: 6, pagesRead: 4, places: 0, proposed: 0, dropped: 0, unverified: 0, referral: 0 })).toMatch(/only 0 held a real customer/);
    expect(thinReason(0, { resultsFound: 0, pagesRead: 0, places: 0, proposed: 0, searches: 3, searchFailed: 3 })).toMatch(/every search failed/);
  });
});
