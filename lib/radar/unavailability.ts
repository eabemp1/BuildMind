import { applicationsExplicitlyClosed } from "@/lib/radar/eligibility";
import { actionDate } from "@/lib/radar/fit";
import type { RadarItem } from "@/lib/radar/types";

/** Auto-discovered history can still be read, but must not prompt new action. */
export function discoveredUnavailable(item: RadarItem, now = Date.now()): "closed" | "elapsed" | null {
  if (item.source !== "discovered" || item.type === "person") return null;
  if (applicationsExplicitlyClosed(item.source_text)) return "closed";
  const date = actionDate(item);
  return date && Date.parse(date) < now ? "elapsed" : null;
}
