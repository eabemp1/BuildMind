import { describe, it, expect } from "vitest";
import { classifyOpportunity, classifyRole } from "@/lib/radar/classify";
import { quoteInSource, quoteMatchesDate, plausibleDate, findMeetingUrl } from "@/lib/radar/extract";
import { fitFor } from "@/lib/radar/fit";
import { nextMove, buildIcs, buildFeedIcs, googleCalendarUrl } from "@/lib/radar/nextMove";
import { cleanPrep } from "@/lib/radar/prep";
import { unsupportedNumbers } from "@/lib/distribution/engine";
import type { RadarItem } from "@/lib/radar/types";

const NOW = Date.parse("2026-10-20T09:00:00Z");
const item = (o: Partial<RadarItem>): RadarItem => ({ id: "11111111-1111-4111-8111-111111111111", type: "event", kind: "meetup", kind_confirmed: true, title: "T", organizer: null, url: null, location: null, is_virtual: false, meeting_url: null, starts_at: null, ends_at: null, deadline_at: null, eligibility: null, cost: null, role: null, next_follow_up_at: null, last_contacted_at: null, notes: null, status: "new", fit_score: null, fit_reasons: null, prep: null, ...o });

describe("classify: never mixes things up", () => {
  const cases: [string, string, string][] = [
    ["hackathon", "Accra Build Weekend Hackathon", "48 hours. Teams of 4. Prizes."],
    ["grant", "Africa Founders Grant 2027", "Non-dilutive funding for early stage. Apply by 30 Nov."],
    ["accelerator", "Founders Accelerator, Cohort 5", "Applications open for the next cohort."],
    ["webinar", "How to find your first 10 users (webinar)", "Join us live online on Zoom."],
    ["workshop", "Customer Interview Workshop", "Hands-on session, bring a laptop."],
    ["conference", "West Africa Tech Summit", "Two days of keynotes and panels."],
    ["meetup", "Founders Networking Night", "Drinks and demos."],
  ];
  it.each(cases)("%s", (kind, title, text) => { expect(classifyOpportunity({ title, text }).kind).toBe(kind); });
  it("a conference with a prize is still a conference", () => {
    expect(classifyOpportunity({ title: "Lagos Startup Summit", text: "Conference with keynotes, a prize for best stand, and a forum." }).kind).toBe("conference");
  });
  it("a conference with a hackathon track is not a hackathon", () => {
    expect(classifyOpportunity({ title: "Dev Conference 2027", text: "Keynotes, forum, and a hackathon track on day two." }).kind).toBe("conference");
  });
  it("links decide meetings and people", () => {
    expect(classifyOpportunity({ url: "https://calendly.com/sam/30min", title: "Chat with Sam" }).kind).toBe("meeting");
    expect(classifyOpportunity({ url: "https://www.linkedin.com/in/sam-doe/" }).kind).toBe("person");
    expect(classifyOpportunity({ url: "https://zoom.us/j/123", title: "Founder Webinar", text: "webinar" }).kind).toBe("webinar");
  });
  it("asks when it cannot tell", () => {
    const c = classifyOpportunity({ title: "Something happening", text: "Come along." });
    expect(c.confirmed).toBe(false);
  });
  it("roles", () => { expect(classifyRole("General Partner at Acme Ventures")).toBe("investor"); expect(classifyRole("Freelance designer")).toBe("customer"); });
});

describe("extraction guards", () => {
  const src = "Applications close on 30 November 2026. Held in Accra, Ghana.";
  it("quotes must appear in the source", () => {
    expect(quoteInSource("Applications close on 30 November 2026", src)).toBe(true);
    expect(quoteInSource("Applications close on 5 December", src)).toBe(false);
  });
  it("dates must agree with their quote", () => {
    expect(quoteMatchesDate("close on 30 November 2026", "2026-11-30T00:00:00Z")).toBe(true);
    expect(quoteMatchesDate("close on 30 November 2026", "2026-12-30T00:00:00Z")).toBe(false);
    expect(quoteMatchesDate("close on 30 November 2026", "2026-11-03T00:00:00Z")).toBe(false);
  });
  it("rejects implausible dates", () => { expect(plausibleDate("2019-01-01", NOW)).toBeNull(); expect(plausibleDate("2026-11-30", NOW)).not.toBeNull(); });
  it("finds a meeting link", () => { expect(findMeetingUrl("Join: https://meet.google.com/abc-defg-hij.")).toBe("https://meet.google.com/abc-defg-hij"); expect(findMeetingUrl("see https://example.com/page")).toBeNull(); });
});

describe("fit and next move", () => {
  const ctx = { stage: "Growth", projectText: "BuildMind daily execution system for solo founders", now: NOW };
  it("a passed item scores 0", () => { expect(fitFor(item({ starts_at: "2026-10-01T10:00:00Z" }), ctx).score).toBe(0); });
  it("an urgent grant at growth stage beats a distant meetup", () => {
    const grant = fitFor(item({ type: "program", kind: "grant", deadline_at: "2026-10-23T00:00:00Z", title: "Founders grant for solo founders" }), ctx);
    const meetup = fitFor(item({ kind: "meetup", starts_at: "2027-03-01T10:00:00Z", title: "Mixer" }), ctx);
    expect(grant.score).toBeGreaterThan(meetup.score);
    expect(grant.reasons.join(" ")).toMatch(/Due in 3 days/);
  });
  it("eligibility and cost become cautions, not silent penalties", () => {
    const f = fitFor(item({ kind: "conference", starts_at: "2026-11-05T09:00:00Z", eligibility: "Open to US citizens only", cost: "Ticket $200" }), ctx);
    expect(f.cautions.join(" ")).toMatch(/eligibility/i); expect(f.cautions.join(" ")).toMatch(/cost/i);
  });
  it("tasks match the type", () => {
    expect(nextMove(item({ type: "program", kind: "grant", deadline_at: "2026-10-23T00:00:00Z" }), NOW)).toMatch(/Apply by/);
    expect(nextMove(item({ kind: "webinar", starts_at: "2026-10-22T10:00:00Z" }), NOW)).toMatch(/calendar/);
    expect(nextMove(item({ type: "meeting", kind: "meeting", starts_at: "2026-10-22T10:00:00Z" }), NOW)).toMatch(/agenda/);
  });
  it("builds a valid .ics with location or meeting link", () => {
    const ics = buildIcs(item({ title: "Demo, night; Accra", starts_at: "2026-10-22T18:00:00Z", meeting_url: "https://meet.google.com/x" }), NOW) as string;
    expect(ics).toContain("BEGIN:VEVENT"); expect(ics).toContain("DTSTART:20261022T180000Z"); expect(ics).toContain("LOCATION:https://meet.google.com/x"); expect(ics).toContain("Demo\\, night\\; Accra");
    expect(buildIcs(item({}), NOW)).toBeNull();
  });
});

describe("prep guard", () => {
  it("drops invented numbers and placeholders", () => {
    const ok = { why_it_fits: "Fits.", questions: ["What do you do today about this?"], intro: "Hi, I build a planning tool for solo founders.", ask: "A 15 minute call" };
    expect(cleanPrep(ok, "planning tool solo founders 15 minute call", unsupportedNumbers)).not.toBeNull();
    expect(cleanPrep({ ...ok, intro: "We already have 4,000 users." }, "planning tool", unsupportedNumbers)).toBeNull();
    expect(cleanPrep({ ...ok, intro: "Hi [Name], I build tools." }, "x", unsupportedNumbers)).toBeNull();
  });
});

describe("Radar eligibility benchmark", () => {
  const future = "2026-10-23T12:00:00Z";
  const onlineGrant = { type: "program", kind: "grant", title: "Startup grant for solar installers", is_virtual: true, deadline_at: future, source: "discovered" } as const;
  const ghana = { stage: "Growth", projectText: "solar installers startup", homeWhere: "Accra, Ghana", now: NOW };
  it("does not let virtual attendance override a US-residency requirement for a Ghanaian founder", () => {
    const excluded = fitFor(item({ ...onlineGrant, eligibility: "Open only to U.S. residents." }), ghana);
    const accessible = fitFor(item({ ...onlineGrant, eligibility: "Open to founders worldwide." }), ghana);
    expect(excluded.band).toBe("skip");
    expect(accessible.score).toBeGreaterThan(excluded.score);
  });
  it("does not treat a deadline which passed this morning as due today", () => {
    expect(fitFor(item({ ...onlineGrant, deadline_at: "2026-10-20T08:59:59Z" }), ghana).band).toBe("skip");
  });
  it("does not mark a restricted opportunity as actionable when eligibility cannot be checked", () => {
    const f = fitFor(item({ ...onlineGrant, eligibility: "Open only to registered startups that have raised at least $500,000." }), ghana);
    expect(f.band).not.toBe("act");
  });
  it("omits unconfirmed founders rather than treating residence and citizenship as interchangeable", () => {
    const f = fitFor(item({ ...onlineGrant, eligibility: "Ghanaian citizens only." }), ghana);
    expect(f.band).not.toBe("act");
  });
  it("does not recommend an explicitly closed application with a future date", () => {
    expect(fitFor(item({ ...onlineGrant, source_text: "Applications are closed." }), ghana).band).toBe("skip");
  });
  it("keeps explicit eligible geography ahead of a high-scoring incompatible online programme", () => {
    const contexts = [
      ["Idea", "Ghana", "US residents only."],
      ["Validation", "Kenya", "Canadian residents only."],
      ["Building", "India", "UK residents only."],
      ["Launch", "Canada", "India residents only."],
      ["Growth", "UK", "Ghana residents only."],
    ];
    for (const [stage, homeWhere, eligibility] of contexts) {
      const ctx = { ...ghana, stage, homeWhere };
      const disqualified = fitFor(item({ ...onlineGrant, eligibility }), ctx);
      const qualified = fitFor(item({ ...onlineGrant, eligibility: "Open to founders worldwide." }), ctx);
      expect(disqualified.band, stage).toBe("skip");
      expect(qualified.score, stage).toBeGreaterThan(disqualified.score);
    }
  });
});

it("suppresses calendar actions for closed and elapsed discoveries but not manual history or negated closure", () => {
  const future = "2026-10-22T12:00:00Z";
  const base = { type: "program", kind: "grant", deadline_at: future } as const;
  const closed = item({ ...base, source: "discovered", title: "Closed QA", source_text: "Applications are closed." });
  const elapsed = item({ ...base, source: "discovered", title: "Elapsed QA", deadline_at: "2026-10-20T08:00:00Z" });
  const prior = item({ ...base, source: "manual", title: "Manual QA", source_text: closed.source_text });
  const open = item({ ...base, source: "discovered", title: "Open QA", source_text: "Applications are not closed." });
  for (const blocked of [closed, elapsed]) {
    expect(buildIcs(blocked, NOW)).toBeNull();
    expect(googleCalendarUrl(blocked, NOW)).toBeNull();
  }
  const feed = buildFeedIcs([closed, elapsed, prior, open], NOW);
  expect(feed).toContain("Manual QA");
  expect(feed).toContain("Open QA");
  expect(feed).not.toMatch(/(?:Closed|Elapsed) QA/);
});

describe("calendar precision for discovered program deadlines", () => {
  it("exports an all-day date and exclusive next day instead of claiming a cutoff hour", () => {
    const programme = item({type:"program",kind:"grant",source:"discovered",deadline_at:"2026-10-23T00:00:00+00:00",ends_at:"2026-11-07T11:30:00Z"});
    const ics = buildIcs(programme, NOW);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261023");
    expect(ics).toContain("DTEND;VALUE=DATE:20261024");
    expect(ics).toContain("Confirm the cutoff time");
    expect(new URL(googleCalendarUrl(programme,NOW)!).searchParams.get("dates")).toBe("20261023/20261024");
    expect(buildFeedIcs([programme], NOW)).toContain("DTSTART;VALUE=DATE:20261023");
  });
  it("retains a user-entered midnight or a non-midnight discovered time", () => {
    const manual = item({type:"program",kind:"grant",deadline_at:"2026-10-23T00:00:00Z"});
    const timed = {...manual,source:"discovered" as const,deadline_at:"2026-10-23T17:00:00Z"};
    expect(buildIcs(manual,NOW)).toContain("DTSTART:20261023T000000Z");
    expect(buildIcs(timed,NOW)).toContain("DTSTART:20261023T170000Z");
  });
});
