import React from "react";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";

const preference = vi.hoisted(() => ({ reduced: false }));
vi.mock("framer-motion", async () => ({
  ...await vi.importActual<typeof import("framer-motion")>("framer-motion"),
  useReducedMotion: () => preference.reduced,
}));
import AchievementMascot from "@/components/achievements/AchievementMascot";

(globalThis as unknown as { React: typeof React }).React = React;

it("renders the same static pre-hydration mascot regardless of browser motion preference", () => {
  preference.reduced = false;
  const serverOrNormal = renderToString(<AchievementMascot />);
  preference.reduced = true;
  const reduced = renderToString(<AchievementMascot />);
  expect(reduced).toBe(serverOrNormal);
  expect(reduced).toContain("Tap the mascot");
  expect(reduced).not.toContain("M30 30 A20 20 0 0 1 70 30");
});
