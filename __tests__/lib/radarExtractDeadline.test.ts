import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractDraft } from "@/lib/radar/extract";

const hooks = vi.hoisted(() => ({ model: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/ai-providers", () => ({ callModelJSON: hooks.model }));
vi.mock("@/lib/pageReader", () => ({ readPage: hooks.read }));

const now = Date.parse("2026-12-16T10:00:00Z");
const url = "https://example.org/program";
function setup(source: string, quote: string, iso = "2027-01-14T23:59:00Z") {
  hooks.read.mockResolvedValue({ ok: true, title: "Founder accelerator", description: "", headings: [], text: source });
  hooks.model.mockResolvedValue({ title: "Founder accelerator", deadline_at: iso, quotes: { deadline_at: quote } });
}
describe("Radar discovery deadline extraction", () => {
  beforeEach(() => vi.clearAllMocks());
  it("rejects a quote about intake opening even when the date matches", async () => {
    const line = "Applications open on January 14, 2027.";
    setup(line, line);
    expect(await extractDraft({ url, origin: "discovery" }, now)).toMatchObject({ deadline_at: null });
  });
  it("does not fill in a year the publisher omitted", async () => {
    const line = "Apply by January 14.";
    setup("2027 accelerator. " + line, line);
    expect(await extractDraft({ url, origin: "discovery" }, now)).toMatchObject({ deadline_at: null });
  });
  it("does not infer a cutoff hour even when the calendar day is confirmed", async () => {
    const line = "Apply by January 14, 2027.";
    setup(line, line);
    expect(await extractDraft({ url, origin: "discovery" }, now)).toMatchObject({ deadline_at: "2027-01-14T00:00:00.000Z" });
    expect(hooks.model).toHaveBeenCalledTimes(1);
    expect(hooks.read).toHaveBeenCalledTimes(1);
  });
  it("preserves the manual draft extraction behavior", async () => {
    const line = "Apply by January 14.";
    setup(line, line);
    expect(await extractDraft({ url }, now)).toMatchObject({ deadline_at: "2027-01-14T23:59:00.000Z" });
  });
});
describe("Radar discovery considers the full source context", () => {
  it.each([
    "Previous round deadline: January 14, 2027.",
    "Deadline: January 14, 2027 (date not final).",
    "Deadline: January 14, 2027. New deadline: January 15, 2027.",
    "Deadline: January 14, 2027. Applications are closed.",
  ])("does not recommend on a misleading partial quote: %s", async (source) => {
    setup(source, "Deadline: January 14, 2027");
    expect(await extractDraft({ url, origin: "discovery" }, now)).toMatchObject({ deadline_at: null });
  });
});

it("carries the HTTP-checked final URL only for automatic discovery", async () => {
  const finalUrl = "https://publisher.example/actual";
  const line = "Apply by January 14, 2027.";
  setup(line, line);
  hooks.read.mockResolvedValue({ ok: true, finalUrl, title: "Founder accelerator", description: "", headings: [], text: line });
  expect(await extractDraft({ url, origin: "discovery" }, now)).toMatchObject({ url, finalUrl });
  expect(await extractDraft({ url }, now)).not.toHaveProperty("finalUrl");
});

it("withholds a dated automatic listing until its explicitly announced intake opens", async () => {
  const deadline = "Apply by January 14, 2027.";
  setup("Applications open January 10, 2027.\n" + deadline, deadline);
  expect(await extractDraft({ url, origin: "discovery" }, now)).toMatchObject({ deadline_at: null });
  expect(await extractDraft({ url, origin: "discovery" }, Date.parse("2027-01-11T00:00:00Z")))
    .toMatchObject({ deadline_at: "2027-01-14T00:00:00.000Z" });
  expect(await extractDraft({ url }, now)).toMatchObject({ deadline_at: "2027-01-14T23:59:00.000Z" });
});
