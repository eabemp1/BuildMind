import { describe, expect, it } from "vitest";
import { resolveCustomerProject } from "../../lib/leads/customerProjectScope";

const older = { id: "old", name: "Previous project" };
const created = { id: "new", name: "New project" };

describe("Find Customers project selection", () => {
  it("does not use the cached first project before the active selection is read", () => {
    expect(resolveCustomerProject([older], undefined)).toBeUndefined();
  });
  it("does not fall through to the previous project when a selected project is absent", () => {
    expect(resolveCustomerProject([older], created.id)).toBeUndefined();
  });
  it("opens the selected project when refreshed summaries contain it", () => {
    expect(resolveCustomerProject([older, created], created.id)).toBe(created);
  });
  it("preserves the first-project default only when there is no selection", () => {
    expect(resolveCustomerProject([older, created], null)).toBe(older);
    expect(resolveCustomerProject([], null)).toBeUndefined();
  });
});
