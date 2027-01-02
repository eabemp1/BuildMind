import type { SampleStage } from "./stageSample";

export const AUDIENCE_LIMIT = 80;
export const GOAL_LIMIT = 140;
export const DESCRIPTION_LIMIT = 200;
export const NOTE_LIMIT = 280;
export const EXAMPLE_AUDIENCE = "independent tutors";
export const EXAMPLE = "LessonLoop helps independent tutors rebook cancelled lessons.";

export function limitField(input: string, limit: number): string {
  return input.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
}
const clean = (text: string, limit: number) => limitField(text, limit).trim().replace(/\s+/gu, " ");

export const KIT = {
  Idea: { title: "Problem interview guide", goal: "Understand how tutors recover a cancelled lesson", fallback: "Find a recurring problem", time: "15 min" },
  Validation: { title: "One-person trial test", goal: "See if a tutor will try rebooking a real lesson", fallback: "Test willingness to try the product", time: "10 min" },
  Launch: { title: "First-use QA checklist", goal: "See if a tutor can rebook without help", fallback: "Find the first obstacle to activation", time: "15 min" },
  Growth: { title: "Channel experiment", goal: "Turn referrals from a tutor group into first bookings", fallback: "Find a repeatable way to reach new users", time: "48 hours" },
  Revenue: { title: "Pricing worksheet", goal: "Learn what a recovered lesson is worth", fallback: "Test willingness to pay for a specific result", time: "20 min" },
} as const;

export function briefFor(stage: SampleStage, audience = "", goal = "", description = "", taskOverride = "") {
  const who = clean(audience, AUDIENCE_LIMIT);
  const aim = clean(goal, GOAL_LIMIT);
  const idea = clean(description, DESCRIPTION_LIMIT);
  const chosenTask = clean(taskOverride, 120).replace(/[.!?]+$/, "");
  const sample = !idea && !aim && !who && !chosenTask;
  const startup = sample ? EXAMPLE : idea || "Your startup";
  // For "we help founders decide what to build", split at the first action verb.
  // The user can correct both parts, and their choices always win.
  const match = idea.match(/\bhelps? (.{2,80}?) (?:to |(?=(?:track|decide|plan|manage|collect|reduce|book|rebook|organize|check|send|sell|save|pay|find|compare|choose|create|build|learn|schedule|recover|monitor|order|deliver|match|automate|run|grow|get|prepare|record)\b))(.{3,120}?)[.!?]?$/i);
  const explicit = idea.match(/\bfor ([^.,!?]{2,80})[.!?]?$/i);
  const group = who || (sample ? EXAMPLE_AUDIENCE : match?.[1] || explicit?.[1] || "one intended user");
  // A narrow set of literal workflow cues keeps the exercise concrete. For unfamiliar
  // descriptions ask the founder to choose a task instead of inventing a capability.
  const cues: [RegExp, string][] = [
    [/\b(rebook|reschedul\w*)\b/i, "reschedule a booking"],
    [/\b(invoic\w*)\b/i, "prepare an invoice"],
    [/\b(stock|inventory|restock\w*)\b/i, "check what needs restocking"],
    [/\b(appointment\w*|booking\w*|book a\b)\b/i, "make a booking"],
    [/\b(deliveries|delivery|deliver\w*)\b/i, "arrange a delivery"],
    [/\b(expenses?|spending)\b/i, "check recent spending"],
    [/\b(signups?|sign.up|registration)\b/i, "finish signing up"],
    [/\b(orders?|ordering)\b/i, "place an order"],
    [/\b(job search|job seekers?)\b/i, "find a suitable job opening"],
  ];
  const cue = (text: string) => cues.find(([pattern]) => pattern.test(text))?.[1];
  const task = sample ? "rebook a cancelled lesson" : chosenTask || match?.[2] || cue(aim) || cue(idea) || "complete the main task";
  const focus = aim || (sample ? KIT[stage].goal : KIT[stage].fallback);
  return { stage, startup, sample, group, focus, task };
}
type Brief = ReturnType<typeof briefFor>;

export function recommendation({stage, group, focus, startup, task}: Brief) {
  const actions = {
    Idea: "Ask for a walkthrough of the last time someone had to " + task + ".",
    Validation: "Arrange one ten-minute trial. Ask the participant to " + task + " using a real example.",
    Launch: "Watch a first-time user try to " + task + " without hints. Mark the first pause.",
    Growth: "Test one introduction channel with three people. Count how many " + task + " within 48 hours.",
    Revenue: "Estimate the value of helping one buyer " + task + ". Test one price against their current alternative.",
  };
  const rationale = {
    Idea: "A recent workaround reveals the cost of the problem before you invest in a solution.",
    Validation: "Trying a real task requires more commitment than saying the idea sounds useful.",
    Launch: "Watching the first attempt shows where the product still depends on your explanation.",
    Growth: "Counting first uses separates a useful channel from one that only attracts clicks.",
    Revenue: "Comparing one price with the current workaround exposes the buying decision behind the interest.",
  };
  const target = group === "one intended user" ? "your intended user" : group;
  return { action: actions[stage], audience: group, startup, rationale: rationale[stage],
    why: rationale[stage] + "\nGoal · " + focus + "\nAudience · " + target };
}

export function customerKit(stage: SampleStage, audience = "", goal = "", description = "", taskOverride = "") {
  const { startup, group, focus, task } = briefFor(stage, audience, goal, description, taskOverride);
  const brief = [startup, "Audience · " + group, "Goal · " + focus, ""].join("\n");
  const sheets: Record<SampleStage, string[]> = {
    Idea: [
      "Ask about one recent experience",
      "1. When did you last need to " + task + "?",
      "2. What happened just before that?",
      "3. Walk me through what you did next.",
      "4. What did it cost in time or money, if anything?",
      "5. What did you do the next time it happened?", "",
      "Observe and record",
      "[ ] A specific recent event  ___", "[ ] A workaround they actually used  ___",
      "[ ] A consequence in their words  ___", "What would disprove my assumption?  ___"
    ],
    Validation: [
      "Hypothesis · Someone in this audience will bring a real example and try to " + task + " this week.",
      "Offer two times, Tuesday or Thursday. Let them choose or decline.", "",
      "Trial · 10 minutes", "[ ] Ask for a real example.", "[ ] Let them try the task without coaching.",
      "[ ] Record the first hesitation and what they did next.", "",
      "Pass if one person attempts the task with their own example. Interest alone is inconclusive.",
      "Booked  ___   Attempted  ___   Finished  ___", "What stopped them?  ___"
    ],
    Launch: [
      "First-use test · [product link]", "Give a new user one task. Ask them to " + task + " without help.", "",
      "[ ] The starting link works on a phone.", "[ ] The first useful action is easy to find.",
      "[ ] Required steps work with a keyboard.", "[ ] A mistake explains how to recover.",
      "[ ] The user can tell when the task is complete.", "",
      "First pause  ___   Time to result  ___", "Expected  ___   Actual  ___",
      "Fix one blocker  ___   Retest with a new user  ___"
    ],
    Growth: [
      "Experiment · 48 hours", "Audience · " + group, "Channel · One relevant community where introductions are welcome",
      "Keep the offer fixed. Ask three people to try to " + task + ". Get permission first.", "",
      "Track each introduction", "1. Reached ___  Replied ___  Started ___  Finished ___",
      "2. Reached ___  Replied ___  Started ___  Finished ___",
      "3. Reached ___  Replied ___  Started ___  Finished ___", "",
      "Conversion · finished ÷ reached × 100. Leave blank if nobody was reached.",
      "Largest drop-off  ___   One variable to change  ___"
    ],
    Revenue: [
      "Value hypothesis · A buyer will pay [amount] per [period] to " + task + " if it costs less than their current workaround.", "",
      "Current alternative  ___", "Time or money per occurrence  ___", "Occurrences per month  ___",
      "Monthly cost avoided  ___   Currency  ___", "Who controls the budget?  ___", "",
      "Test one specific offer at one price.", "Ask what they would need to approve it.",
      "Objection  ___   Agreed next step and date  ___", "Payment received?  Yes / No / Unknown",
      "Count only payments you can verify."
    ],
  };
  return brief + "\n" + sheets[stage].join("\n");
}

export const outcomes = {
  completed: "Completed", partial: "Partly done", blocked: "Blocked", silence: "No reply",
  positive: "Positive response", learned: "Learned something",
} as const;
export type Outcome = keyof typeof outcomes;

type Move = [string, string];
const moves: Record<SampleStage, Record<Outcome, Move>> = {
  Idea: {
    completed: ["Interview a second person about the same event.", "A second example can challenge the first story."],
    partial: ["Follow up on the missing detail. Ask what the workaround cost.", "A specific consequence makes the story testable."],
    blocked: ["Observe one workaround in a public support discussion.", "One observed example gives you a narrower interview question."],
    silence: ["Ask a community host for one warm introduction instead.", "Silence leaves both the problem and the channel untested."],
    positive: ["Book a short interview and ask for one recent example.", "Interest gives you a chance to hear what actually happened."],
    learned: ["Rewrite the problem in the person’s words and test it with a second person.", "Your new observation needs a counterexample."],
  },
  Validation: {
    completed: ["Repeat the same trial with a different participant.", "A completed trial can be an exception."],
    partial: ["Retest just the first unfinished step with the same input.", "This isolates the smallest source of friction."],
    blocked: ["Run a manual version of one trial step with a sample input.", "This checks feasibility before asking for another commitment."],
    silence: ["Offer the same trial through a trusted referral instead.", "Changing only the channel tests whether the invitation reached a suitable person."],
    positive: ["Offer two trial times and request a real example to bring.", "A positive reply still leaves the trial untested."],
    learned: ["Revise one acceptance criterion and repeat the trial.", "Changing one assumption keeps the next comparison meaningful."],
  },
  Launch: {
    completed: ["Invite a second new user to repeat the task on another device.", "One smooth path can hide device-specific issues."],
    partial: ["Reproduce the first pause on the same device and retest that step.", "The first unfinished step is a concrete place to investigate."],
    blocked: ["Reproduce the blocker from a clean session and capture the failing step.", "Fixing access comes before measuring first use."],
    silence: ["Recruit one tester through a relevant group instead of repeating the invite.", "You need an observed attempt to diagnose usability."],
    positive: ["Schedule an unassisted walkthrough and ask the tester to think aloud.", "Interest alone tells you nothing about the first-use path."],
    learned: ["Change one confusing instruction and observe a fresh attempt.", "A small change makes the observation testable."],
  },
  Growth: {
    completed: ["Compare reached, started and finished counts. Test one change at the largest drop-off.", "The funnel reveals where to spend the next experiment."],
    partial: ["Trace one person’s path from introduction to first use.", "A partial funnel needs a reason for the drop-off."],
    blocked: ["Ask one community moderator which introduction format is allowed.", "Channel access must be resolved before testing conversion."],
    silence: ["Try three warm referrals with the same offer and time window.", "A different channel tests reach without changing the offer."],
    positive: ["Follow one respondent through their first product task.", "A reply only measures interest. First use is the next signal."],
    learned: ["Repeat with the same audience and change only the opening offer.", "Changing one variable makes the new result easier to interpret."],
  },
  Revenue: {
    completed: ["Check the decision record for a dated commitment or payment receipt.", "Completing a conversation does not establish revenue."],
    partial: ["Ask who approves the budget and when they decide.", "An incomplete decision needs a clear owner."],
    blocked: ["Ask the buyer to compare the offer to the cost of doing nothing.", "The obstacle may be value, timing or authority."],
    silence: ["Ask a trusted customer contact for a buyer introduction at the same price.", "Silence is too ambiguous to justify a discount."],
    positive: ["Request a dated decision on one clearly priced pilot.", "A positive response is not a payment."],
    learned: ["Recalculate the monthly value with the buyer’s own figures.", "The observed alternative gives you a better price comparison."],
  },
};

export function adapt(brief: Brief, outcome: Outcome) {
  const [next, reason] = moves[brief.stage][outcome];
  return { next, reason, goal: brief.focus, audience: brief.group, task: brief.task };
}
