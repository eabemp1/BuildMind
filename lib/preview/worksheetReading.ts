import type { SampleStage } from "./stageSample";

// Worksheet values are typed by the founder. Never infer an observation from
// the worksheet template, note text, a click, or an empty number field.
export type Fields = Partial<Record<"finding" | "reached" | "started" | "finished" | "cost" | "frequency" | "price", string>>;
export interface Reading {
  summary: string;
  next: string;
  reason: string;
}

type Choice = [label: string, next: string, reason: string];
export const observations: Record<Exclude<SampleStage, "Growth" | "Revenue">, { question: string; choices: Choice[] }> = {
  Idea: {
    question: "What did the person describe?",
    choices: [
      ["An opinion only", "Ask when this last happened and what they did first.", "An opinion leaves the actual behavior unknown."],
      ["A recent workaround", "Time one step of the workaround with permission.", "A real example gives you a process to measure."],
      ["A recurring cost or delay", "Ask a second person about the same cost before suggesting a solution.", "A repeated cost for one person may still be unusual for the group."],
    ],
  },
  Validation: {
    question: "How far did the trial get?",
    choices: [
      ["Agreed to a time", "Ask them to bring one real example to the booked trial.", "A booking is a commitment to meet. The trial has yet to start."],
      ["Tried a sample only", "Repeat the task using their own example.", "Sample data can hide the constraints of their usual work."],
      ["Tried their own example", "Compare the attempt with their usual process and record where it differed.", "This meets the sample trial criterion. It says nothing yet about repeat use."],
    ],
  },
  Launch: {
    question: "Where did the first attempt stop?",
    choices: [
      ["Couldn’t get in", "Open the same starting link in a fresh session on that device.", "An access problem prevents a fair test of the task."],
      ["Couldn’t find the first step", "Change the first action label and watch a new user look for it.", "The test stopped before anyone could try the workflow."],
      ["Stopped midway", "Recreate the last successful step and try the same input at the next one.", "That transition is the narrowest place to look for the blocker."],
      ["Finished with help", "Remove one hint and repeat with a new user.", "Help may have hidden a step the product needs to explain."],
      ["Finished unaided", "Run the same task on another device without hints.", "One unaided finish gives you a baseline for comparison."],
    ],
  },
};

export function interpret(stage: SampleStage, fields: Fields): Reading | string {
  if (stage !== "Growth" && stage !== "Revenue") {
    const option = observations[stage].choices.find(([label]) => label === fields.finding);
    if (!option) return "Choose what you observed to see a more specific step.";
    const [summary, next, reason] = option;
    return { summary, next, reason };
  }
  const count = /^\d{1,6}$/;
  if (stage === "Growth") {
    const values = [fields.reached, fields.started, fields.finished];
    if (values.some(v => !v)) return "Enter all three counts. Use 0 only for a known zero.";
    if (!values.every(v => count.test(v!))) return "Use whole counts from 0 to 999999.";
    const [reach, start, finish] = values.map(Number);
    if (start > reach) return "Started cannot exceed people reached.";
    if (finish > start) return "Finished cannot exceed people who started.";
    if (!reach) return {
      summary: "Nobody reached · Rate unavailable",
      next: "Confirm one introduction reached the intended person before comparing channels.",
      reason: "With nobody reached there is no conversion rate to compare.",
    };
    const raw = 100 * finish / reach;
    const rate = raw > 0 && raw < 0.1 ? "<0.1" : raw > 99.9 && raw < 100 ? ">99.9" : String(Number(raw.toFixed(1)));
    const lostBefore = reach - start, lostDuring = start - finish;
    const summary = finish + " of " + reach + " finished · " + rate + "%";
    const losses = lostBefore + " didn’t start. " + lostDuring + " started but didn’t finish. ";
    if (lostBefore === lostDuring) return {
      summary,
      next: lostBefore ? "Ask one person from each group where they hesitated." : "Repeat the same offer with another small group.",
      reason: losses + (lostBefore ? "The two steps lost equal numbers of people." : "Check whether another group can repeat this result."),
    };
    return lostBefore > lostDuring ? {
      summary, next: "Keep the channel fixed and test a clearer invitation to start.",
      reason: losses + "The larger loss came before the first attempt.",
    } : {
      summary, next: "Watch one starter try the task and capture the first pause.",
      reason: losses + "More people dropped out during the task.",
    };
  }
  const { cost, frequency, price } = fields;
  if (!cost || !frequency || !price) return "Enter both amounts in one currency and the number of uses per month.";
  const amount = /^\d{1,7}(?:[.,]\d{1,2})?$/;
  if (![cost, price].every(v => amount.test(v))) return "Enter nonnegative amounts with up to seven digits and two decimals. Omit thousands separators.";
  if (!count.test(frequency)) return "Use a whole number of uses from 0 to 999999.";
  const cents = (raw: string) => {
    const [units, fraction = ""] = raw.split(/[.,]/);
    return Number(units) * 100 + Number(fraction.padEnd(2, "0"));
  };
  const monthly = cents(cost) * Number(frequency), offer = cents(price);
  const summary = "Current monthly cost " + (monthly / 100).toFixed(2) + " · Proposed price " + (offer / 100).toFixed(2);
  if (!monthly) return { summary, next: "Ask what time or inconvenience the current approach creates.",
    reason: "There is no measured cash cost here. Test another benefit." };
  if (!offer) return { summary, next: "Choose a specific paid offer for the next conversation.",
    reason: "A free trial cannot test willingness to pay." };
  return monthly > offer ? {
    summary, next: "Ask which part of the current cost the product would actually replace.",
    reason: "The proposed price is below current spending. The difference is only a potential saving.",
  } : {
    summary, next: "Ask what extra result would justify switching at that price.",
    reason: "Matching or exceeding the current cost leaves no cash saving on its own.",
  };
}
