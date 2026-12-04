/**
 * Three different things a founder may record after a check. Reflection stores which one actually happened.
 * They are never merged: warm words are not a pilot, and a pilot is not money.
 */
export const OUTCOMES = ["interest_expressed", "pilot_agreed", "money_paid"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const OUTCOME_LABEL: Record<Outcome, string> = {
  interest_expressed: "Said they were interested",
  pilot_agreed: "Agreed to a pilot",
  money_paid: "Paid money",
};
