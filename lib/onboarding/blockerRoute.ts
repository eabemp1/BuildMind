/**
 * Maps the concern a new founder picks in onboarding to the tool for it, and to the first task Today shows.
 * The first concern they tapped that has a tool wins. Pure and client-safe.
 */
export type BlockerTool = "find_customers" | "experiment" | "break_my_startup";

export interface BlockerRoute { tool: BlockerTool; task: string; why: string; firstStep: string }

export const BLOCKER_ROUTES: Record<BlockerTool, BlockerRoute> = {
  find_customers: {
    tool: "find_customers",
    task: "Use Find Customers to pick one person who fits, then send them one short question about their problem.",
    why: "You said reaching customers is in the way, so today starts with one real person.",
    firstStep: "Open Find Customers from the menu.",
  },
  experiment: {
    tool: "experiment",
    task: "Set up one small test in Experiments: who you will ask, what you will offer, and what reply counts as a yes.",
    why: "You want to know if people want this, so decide what would prove it before building more.",
    firstStep: "Open Experiments from the menu.",
  },
  break_my_startup: {
    tool: "break_my_startup",
    task: "Run Break My Startup on your idea, then write one reason a customer would pick you over the competitor.",
    why: "You said a competitor is ahead, so find where your idea is weakest against them.",
    firstStep: "Open Break My Startup from the menu.",
  },
};

export const CONCERN_TOOL: Readonly<Record<string, BlockerTool>> = {
  "I need my first customers": "find_customers",
  "Avoiding talking to customers": "find_customers",
  "I want to test my idea": "experiment",
  "Don't know if people want this": "experiment",
  "A competitor is ahead of me": "break_my_startup",
};

export function routeForConcerns(concerns: readonly string[]): BlockerRoute | null {
  const hit = concerns.find((c) => Object.prototype.hasOwnProperty.call(CONCERN_TOOL, c));
  return hit ? BLOCKER_ROUTES[CONCERN_TOOL[hit]] : null;
}
