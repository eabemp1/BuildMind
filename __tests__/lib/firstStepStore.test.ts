// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { buildFirstAction } from "@/lib/onboarding/firstAction";
import { clearFirstStep, loadFirstStep, saveFirstStep } from "@/lib/onboarding/firstStepStore";

const action = buildFirstAction({ ownerId: "owner-a", projectId: "project-a", worries: ["I need customers"] })!;
beforeEach(() => window.sessionStorage.clear());

it("returns the step only to the same founder and project", () => {
  saveFirstStep(action);
  expect(loadFirstStep("owner-a", "project-a")).toEqual(action);
  expect(loadFirstStep("owner-b", "project-a")).toBeNull();
  expect(loadFirstStep("owner-a", "project-b")).toBeNull();
});

it("is gone after dismissal and ignores damaged data", () => {
  saveFirstStep(action);
  clearFirstStep();
  expect(loadFirstStep()).toBeNull();
  window.sessionStorage.setItem("bm_first_step", "{not json");
  expect(loadFirstStep()).toBeNull();
});
