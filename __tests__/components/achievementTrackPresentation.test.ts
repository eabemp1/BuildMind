import { describe, expect, it } from "vitest";
import { getAchievementTracks, type AchievementStats } from "@/lib/achievements";
import { getTrackPresentation } from "@/components/achievements/trackPresentation";

const tracks = getAchievementTracks().tracks;
const tasks = tracks.find(t => t.track === "tasks")!;
const ai = tracks.find(t => t.track === "ai")!;
const stats = (checkInsDone = 0, aiMessages = 0): AchievementStats => ({
  streak: 0, maxStreak: 0, checkInsDone, aiMessages, projectsCreated: 0,
  reflectionsLogged: 0, planUpgraded: false, venturesViewed: false,
  breakMyStartupUsed: false, reportViewed: false, shareUsed: false, daysActive: 0,
});
const ids = (...earned: string[]) => new Set(earned);

describe("achievement track presentation", () => {
  it("keeps an empty set and zero activity locked, not earned", () => {
    expect(getTrackPresentation(tasks, stats(), ids())).toMatchObject({
      level: 0, isMaxed: false, statusLabel: "Locked", cardState: "locked",
      medalState: "locked", progress: { current: 0, target: 5 }, heldTier: null,
    });
  });
  it("does not invent progress when stats are not loaded", () => {
    expect(getTrackPresentation(tasks, null, ids("ai_first"))).toMatchObject({
      level: 0, statusLabel: "Locked", progress: null, medalState: "locked",
    });
  });
  it("records progress without upgrading an unearned badge", () => {
    expect(getTrackPresentation(tasks, stats(2), ids())).toMatchObject({
      level: 0, statusLabel: "In progress", cardState: "in_progress", medalState: "progress",
      progress: { current: 2, target: 5 }, heldTier: null,
    });
  });
  it("shows near-threshold progress truthfully", () => {
    expect(getTrackPresentation(tasks, stats(4), ids())).toMatchObject({
      level: 0, statusLabel: "In progress", cardState: "nearly_there", near: true,
      progressLabel: "Almost there",
    });
  });
  it.each([5, 190])("threshold reached is not earned unless its ID is recorded (%d)", count => {
    expect(getTrackPresentation(tasks, stats(count), ids())).toMatchObject({
      level: 0, statusLabel: "In progress", cardState: "in_progress", medalState: "progress",
      thresholdMet: true, near: false, progressLabel: "Threshold met, not earned yet",
      progress: { current: 5, target: 5 }, heldTier: null,
    });
  });
  it("retains already earned medals even if current stats reset or are not loaded", () => {
    for (const value of [stats(), null]) {
      expect(getTrackPresentation(tasks, value, ids("tasks_5"))).toMatchObject({
        level: 1, statusLabel: "In progress", cardState: "in_progress", medalState: "unlocked",
        shown: { id: "tasks_10" }, heldTier: { id: "tasks_5" },
      });
    }
  });
  it("uses the actually earned highest badge, never an ordinal guess for nonconsecutive IDs", () => {
    expect(getTrackPresentation(tasks, stats(25), ids("tasks_25", "ai_first"))).toMatchObject({
      level: 1, statusLabel: "In progress", shown: { id: "tasks_5" },
      heldTier: { id: "tasks_25" }, medalState: "unlocked",
    });
  });
  it("does not expose hidden-tier progress before the secret ID is earned", () => {
    expect(getTrackPresentation(tasks, stats(100), ids("tasks_5","tasks_10","tasks_25","tasks_50"))).toMatchObject({
      level: 4, statusLabel: "In progress", secretNext: true, progress: null,
      thresholdMet: false, shown: { id: "tasks_100" }, heldTier: { id: "tasks_50" },
    });
  });
  it("only calls the entire track earned when every tier has its recorded ID", () => {
    expect(getTrackPresentation(ai, stats(0,0), ids("ai_first","ai_10","ai_50"))).toMatchObject({
      level: 3, isMaxed: true, statusLabel: "Earned", cardState: "unlocked",
      shown: { id: "ai_50" }, heldTier: { id: "ai_50" }, progress: null, medalState: "unlocked",
    });
  });
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -9])("invalid or negative progress cannot invent a badge (%s)", count => {
    expect(getTrackPresentation(tasks, stats(count), ids())).toMatchObject({
      level: 0, statusLabel: "Locked", cardState: "locked", heldTier: null, thresholdMet: false,
    });
  });
});
