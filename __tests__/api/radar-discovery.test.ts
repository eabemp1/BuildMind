import { describe, expect, it, vi, beforeEach } from "vitest";
import { FakeDb } from "../helpers/fakeAdmin";
import type { SupabaseClient } from "@supabase/supabase-js";

const h = vi.hoisted(() => ({ search: vi.fn(), extract: vi.fn() }));
vi.mock("@/lib/search", () => ({ webSearch: h.search }));
vi.mock("@/lib/radar/extract", () => ({ extractDraft: h.extract }));
import { runDiscovery } from "@/lib/radar/discoverRun";

const alpha = "bcdfac35-741c-453a-9e7c-81029e079a57";
const bravo = "0dee6005-bf49-4ce5-8520-32f470b37732";
const other = "c6bd7679-0814-4e41-8eb8-27664f127e69";
const uid = "8b0272e8-b93e-4e4d-97d8-de63e69b295e";
const link = "https://organizer.example/solar?cycle=2027";
const date = "2027-01-14T18:00:00.000Z";
const insertSeed = (id: string, name: string, updated_at: string, user_id = uid) => ({
  id, name, user_id, updated_at, startup_stage: "growth", description: "solar startup for solar installers", problem: "solar installers", target_users: "solar installers",
});
let db: FakeDb;
const go = (projectId?: string | null) => runDiscovery(db as unknown as SupabaseClient, { userId: uid, projectId, mode: "auto", where: "Ghana" });

beforeEach(() => {
  db = new FakeDb({ projects: [
    insertSeed(alpha, "Alpha", "2026-12-15"),
    insertSeed(bravo, "Bravo", "2026-12-12"),
    insertSeed(other, "Other", "2026-12-16", "another account"),
  ] });
  h.search.mockReset().mockResolvedValue({ scraped: true, results: [{ title: "Solar installer startup grant", url: link, snippet: "Grants for solar installers" }] });
  h.extract.mockReset().mockResolvedValue({
    kind: "grant", kind_confirmed: true, alternatives: [], title: "Solar installer grant", url: link,
    deadline_at: date, eligibility: "Open to founders worldwide.", source_text: "Applications close on January 14, 2027.",
  });
});

describe("automatic and manual Radar searches keep project identity", () => {
  it("assigns an automatic discovery to the same latest owned project used for ranking", async () => {
    const r = await go(null);
    expect(r.ok && r.added).toHaveLength(1);
    expect(db.rows("radar_items").map(x => x.project_id)).toEqual([alpha]);
  });

  it("an explicit project gets its own discovery even if another project already tracks the same cycle", async () => {
    db.rows("radar_items").push({ user_id: uid, project_id: alpha, url: link });
    const r = await go(bravo);
    expect(r.ok && r.added).toHaveLength(1);
    expect(db.rows("radar_items").map(x => x.project_id)).toEqual([alpha, bravo]);
    await go(bravo);
    expect(db.rows("radar_items")).toHaveLength(2);
  });

  it("does not call providers for another account's project", async () => {
    const r = await go(other);
    expect(r.ok).toBe(false);
    expect(h.search).not.toHaveBeenCalled();
    expect(h.extract).not.toHaveBeenCalled();
  });
});

describe("automatic Radar confirms program deadlines before saving", () => {
  it("does not promote a program's start date into an actionable deadline", async () => {
    h.extract.mockResolvedValueOnce({
      kind: "grant", kind_confirmed: true, alternatives: [], title: "Solar installer grant", url: link,
      starts_at: date, deadline_at: null, eligibility: "Open to founders worldwide.", source_text: "Programme starts January 14, 2027.",
    });
    const r = await go(alpha);
    expect(r).toMatchObject({ ok: true, added: [], stats: { undated: 1 } });
    expect(db.rows("radar_items")).toHaveLength(0);
  });
  it("opts into strict extraction for discovery without changing manual link import", async () => {
    await go(alpha);
    expect(h.extract).toHaveBeenCalledWith({ url: link, origin: "discovery" });
  });
});

describe("deduplication uses the fetched destination, not just a search hit", () => {
  it("does not insert a second copy through a different link in the same project", async () => {
    const alias = "https://index.example/listing/solar";
    db.rows("radar_items").push({ user_id: uid, project_id: alpha, url: link });
    h.search.mockResolvedValue({ scraped: true, results: [{ title: "Solar installer startup grant", url: alias, snippet: "Grants for solar installers" }] });
    h.extract.mockResolvedValue({ ...h.extract.getMockImplementation()?.(), kind: "grant", kind_confirmed: true, alternatives: [], title: "Solar installer grant", url: alias, finalUrl: link + "&utm_source=referral", deadline_at: date, eligibility: "Open to founders worldwide.", source_text: "Applications close on January 14, 2027." });
    expect(await go(alpha)).toMatchObject({ ok: true, added: [], stats: { seen: expect.any(Number) } });
    expect(db.rows("radar_items")).toHaveLength(1);
    expect(await go(bravo)).toMatchObject({ ok: true, added: [{ title: "Solar installer grant" }] });
    expect(db.rows("radar_items").at(-1)).toMatchObject({ project_id: bravo, url: link });
  });

  it("preserves edition selectors on the submitted URL when a generic redirect drops them", async () => {
    const older = "https://organizer.example/solar?cycle=2026";
    const current = "https://organizer.example/solar?cycle=2027";
    db.rows("radar_items").push({ user_id: uid, project_id: alpha, url: older });
    h.extract.mockResolvedValue({ kind: "grant", kind_confirmed: true, alternatives: [], title: "Solar installer grant", url: current, finalUrl: "https://organizer.example/solar", deadline_at: date, eligibility: "Open to founders worldwide.", source_text: "Applications close on January 14, 2027." });
    expect(await go(alpha)).toMatchObject({ ok: true, added: [{ title: "Solar installer grant" }] });
    expect(db.rows("radar_items").at(-1)?.url).toBe(current);
  });
});
