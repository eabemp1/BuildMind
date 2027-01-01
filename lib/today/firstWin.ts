import type { PrepKind } from "@/lib/prep/kinds";

// Presentation only. Today already chose the task and Work route.
const guidance: Record<PrepKind, [string, string]> = {
  validation_kit: ["Open interview guide", "Record one thing the person actually tried."],
  outreach: ["Prepare my message", "Record who you reached and whether they replied."],
  prospects: ["Find people to contact", "Identify one person and the source that makes them a fit."],
  pricing_test: ["Prepare a pricing test", "Record what someone committed to, separately from what they said."],
  launch_plan: ["Prepare a launch plan", "Note the first signup or where someone stopped."],
  landing: ["Draft my landing page", "Ask one visitor to describe the offer in their own words."],
  post: ["Draft my post", "Note one question or response from your target audience."],
  investor_update: ["Draft an update", "Record which claims you can support and what you still need."],
  seo: ["Prepare a search brief", "Write down the exact words a customer used to look for help."],
  competitor_brief: ["Compare alternatives", "Save one source that shows how someone solves this today."],
  video_script: ["Draft my script", "Check what one viewer understood after watching."],
  build_plan: ["Plan the next build", "Record what you tested and what happened."],
  action_plan: ["Prepare my next step", "Write down what changed, even if you got stuck."],
};

export function firstWin(kind: PrepKind | null, saved: boolean, action?: string | null) {
  // A generic action plan can still explicitly request a past-behavior interview.
  // Only the local guide shortcut changes. The Today recommendation stays intact.
  if (kind === "action_plan" && !saved && /\bask\b.{1,80}\bwhat they (?:tried|did|used)\b/i.test(action ?? "")) {
    kind = "validation_kit";
  }
  const [label, evidence] = guidance[kind ?? "action_plan"];
  return { label: saved ? "Open saved work" : label, evidence, interview: kind === "validation_kit" && !saved };
}
