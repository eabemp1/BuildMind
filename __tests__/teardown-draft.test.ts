import { afterEach, describe, expect, it, vi } from "vitest";
import { saveTeardownDraft, readTeardownDraft, clearTeardownDraft } from "@/lib/break/frontDoor";
import { firstTouch } from "@/lib/funnel/source";

function browserStorage() {
  const backing = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => backing.set(key, value),
    removeItem: (key: string) => backing.delete(key),
  } });
  return backing;
}

afterEach(() => vi.unstubAllGlobals());

describe("teardown signup handoff", () => {
  it("keeps the submitted idea available until onboarding accepts it", () => {
    const storage = browserStorage();
    saveTeardownDraft("  A private inventory tool & stock tracker.  ", 1000);
    expect(readTeardownDraft(1100)).toBe("A private inventory tool & stock tracker.");
    expect(readTeardownDraft(1200)).toBe("A private inventory tool & stock tracker.");
    clearTeardownDraft();
    expect(readTeardownDraft(1200)).toBe("");
    expect(storage.size).toBe(0);
  });

  it("rejects and removes an expired, malformed or future-dated draft", () => {
    const storage = browserStorage();
    saveTeardownDraft("Old draft", 1000);
    expect(readTeardownDraft(1000 + 24 * 60 * 60 * 1000)).toBe("");
    expect(storage.size).toBe(0);
    saveTeardownDraft("Future draft", 2000);
    expect(readTeardownDraft(1000)).toBe("");
    storage.set("bm_teardown_draft", "{");
    expect(readTeardownDraft(1000)).toBe("");
    expect(storage.size).toBe(0);
  });

  it("does not block navigation when browser storage is unavailable", () => {
    vi.stubGlobal("window", { get localStorage() { throw Error("Blocked"); } });
    expect(() => saveTeardownDraft("Unsaved draft")).not.toThrow();
    expect(readTeardownDraft()).toBe("");
    expect(() => clearTeardownDraft()).not.toThrow();
  });
});

describe("existing attribution on onboarding", () => {
  it("does not create a direct first touch when no visit was captured", () => {
    const values = browserStorage();
    Object.assign(window, { location: { search: "", hostname: "buildmind.live" } });
    vi.stubGlobal("document", { referrer: "" });
    expect(firstTouch(false)).toBeNull();
    expect(values.size).toBe(0);
  });
  it("keeps a previously captured tagged touch", () => {
    const values = browserStorage();
    const campaign = { vid: "browser-1", source: "youtube", medium: "organic_social", campaign: "first_customers" };
    values.set("bm_first_touch", JSON.stringify(campaign));
    expect(firstTouch(false)).toEqual(campaign);
  });
});
