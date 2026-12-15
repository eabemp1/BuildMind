import { describe, expect, it } from "vitest";
import { needsConnector, availableConnectorSuggestion } from "@/lib/integrations/todaySuggestion";

const ready = {
  searchConsole: false, github: false, notion: false, linear: false,
  stripe: false, polar: false, paystack: false, revenueManual: false,
  suggestionReady: { search_console: true, github: true, linear: true, notion: true, payments: true },
};
describe("Today connector suggestions", () => {
  it.each([
    ["Improve the search title of a page with high impressions and no clicks", "search_console"],
    ["Review the merged pull requests before drafting release notes", "github"],
    ["Triage the Linear issues that are blocking the release", "linear"],
    ["Review the Notion decisions before choosing the next milestone", "notion"],
    ["Check last month's paid orders and report our MRR", "payments"],
  ])("suggests one appropriate source for %s", (task, provider) => {
    expect(needsConnector(task)).toBe(provider);
  });
  it("avoids pitches on ordinary tasks, drafts and generic build work", () => {
    for (const task of ["Fix the first signup error", "Call one baker", "Try a different pricing offer", "Draft the homepage headline", "Build a form", "Don't connect GitHub for this task"]) {
      expect(needsConnector(task)).toBeNull();
    }
  });
  it("doesn't guess when the task explicitly spans more than one source", () => {
    expect(needsConnector("Compare Linear issues against the Notion decisions")).toBeNull();
  });
  it("requires status and OAuth readiness and doesn't re-prompt existing connections", () => {
    expect(availableConnectorSuggestion("search_console", null)).toBeNull();
    expect(availableConnectorSuggestion("search_console", { ...ready, suggestionReady: {} })).toBeNull();
    expect(availableConnectorSuggestion("search_console", { ...ready, searchConsole: true })).toBeNull();
    expect(availableConnectorSuggestion("linear", ready)?.href).toBe("/api/integrations/linear/connect?return=/settings");
  });
  it("never chooses a payment provider for the founder and hides the suggestion once revenue context exists", () => {
    expect(availableConnectorSuggestion("payments", { ...ready, paystack: true })).toBeNull();
    expect(availableConnectorSuggestion("payments", { ...ready, revenueManual: true })).toBeNull();
    expect(availableConnectorSuggestion("payments", ready)?.href).toBe("/settings?tab=integrations#payment-apps");
  });
});
