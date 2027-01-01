/** Compose the one concrete task using an evidenced channel, not an arbitrary default. */
import type { Mission } from "@/lib/todayMission";
import { ALLOWED_PLATFORMS, allNamedPlatforms } from "@/lib/today/platformInText";
import { chooseTodayChannel, repairAddedChannel } from "@/lib/today/channelCoherence";
export { ALLOWED_PLATFORMS };

export function normalizePlatform(raw: string | undefined): string {
  const names = allNamedPlatforms(raw ?? "");
  return names.length === 1 ? names[0] : "";
}

export interface StructuredAction {
  kind?: string;
  platform?: string;
  count?: number;
  user_type?: string;
  task: string;
  rationale: string;
  draft?: string;
  done_when?: string;
  first_step?: string;
  minutes?: number;
}

export function composeConcreteTask(structured: StructuredAction, mission?: Mission): { task: string; platform: string; count: number } {
  if (mission && !mission.requires.platform && !mission.requires.number) {
    return { task: (structured.task ?? "").trim(), platform: "", count: 0 };
  }
  let task = repairAddedChannel((structured.task ?? "").trim());
  const inTask = allNamedPlatforms(task);
  const platform = chooseTodayChannel({ action: task, platform: structured.platform, firstStep: structured.first_step }) ?? "";
  const count = Number.isFinite(structured.count) && (structured.count as number) >= 1 ? Math.round(structured.count as number) : 3;
  const needNumber = (mission?.requires.number ?? true) && !/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(task);
  // Without an explicit task/first-step/metadata destination, leave it missing.
  // The rubric will use an already available deterministic fallback; no retry.
  const needPlatform = (mission?.requires.platform ?? true) && inTask.length === 0 && Boolean(platform);
  if (!task) {
    task = ["Advance today's goal", needNumber ? "with " + count + " " + (structured.user_type || "people") : "", needPlatform ? "on " + platform : ""].filter(Boolean).join(" ") + ".";
  } else if (needPlatform || needNumber) {
    const missing = [needNumber ? count + " " + (structured.user_type || "people") : null, needPlatform ? "on " + platform : null].filter(Boolean).join(" ");
    task = task.replace(/[.!?]\s*$/, "") + " — " + missing + ".";
  }
  return { task, platform, count };
}
