/** Pricing interview notes are self-reported, session-only and never a payment record. */
export const PRICING_REACTIONS = {
  not_discussed: "Price not discussed",
  declined: "Declined the offer",
  unsure: "Asked questions or was unsure",
  expressed_interest: "Expressed willingness to pay",
  agreed_followup: "Agreed to a specific follow-up",
} as const;
export type PricingReaction = keyof typeof PRICING_REACTIONS | "";
export type PricingConversation = {
  currentBehavior: string;
  pricePresented: string;
  reaction: PricingReaction;
  observation: string;
};
export const EMPTY_PRICING_CONVERSATION: PricingConversation = { currentBehavior: "", pricePresented: "", reaction: "", observation: "" };
export const MAX_PRICING_NOTE = 1000;
export const MAX_PRICE_DESCRIPTION = 160;

export function pricingConversationSummary(form: PricingConversation) {
  const behavior = form.currentBehavior.trim().slice(0, MAX_PRICING_NOTE);
  const price = form.pricePresented.trim().slice(0, MAX_PRICE_DESCRIPTION);
  const observation = form.observation.trim().slice(0, MAX_PRICING_NOTE);
  const reaction = Object.prototype.hasOwnProperty.call(PRICING_REACTIONS, form.reaction) ? form.reaction as keyof typeof PRICING_REACTIONS : "";
  const error = reaction && reaction !== "not_discussed" && !price
    ? "Record the actual price and terms presented before classifying the reaction."
    : reaction === "not_discussed" && price ? "Clear the presented price or choose the reaction to that offer." : "";
  const next = error ? null : reaction === "declined"
    ? "Ask what made the offer unsuitable: problem, value, timing, budget or buying process. Do not assume lowering the price is the answer."
    : reaction === "unsure"
      ? "Clarify which outcome or term was unclear, then test one revised explanation."
      : reaction === "expressed_interest"
        ? "Ask for a concrete next step the person can opt into. Stated willingness is not a sale."
        : reaction === "agreed_followup"
          ? "Prepare the agreed follow-up and record what actually happens. Do not count this as revenue."
          : "Learn how the person handled the problem last time and what it cost before asking about a specific offer.";
  const hasNotes = Boolean(behavior || price || reaction || observation);
  return { behavior, price, observation, reaction, error, next, hasNotes, canReview: hasNotes && !error };
}

export function pricingConversationReport(title:string, form:PricingConversation):string|null {
  const r=pricingConversationSummary(form);
  if(!r.canReview)return null;
  return [
    title,
    "Founder-reported pricing conversation — not independently verified",
    "",
    "Past behavior or cost: "+(r.behavior||"Not recorded"),
    "Price and terms actually presented: "+(r.price||"Not recorded"),
    "Reported reaction: "+(r.reaction?PRICING_REACTIONS[r.reaction]:"Not recorded"),
    "Evidence / objection: "+(r.observation||"Not recorded"),
    "",
    "Suggested next step: "+r.next,
    "",
    "A single conversation is not market validation. Stated willingness and a follow-up are not a payment, signup, or change to published pricing. Review and manually record relevant evidence in Reflect for the source draft's project.",
  ].join("\n");
}
