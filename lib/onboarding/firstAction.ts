const routes = {
  customers: "/customers",
  experiment: "/experiments",
  competition: "/break",
  resources: "/work",
} as const;
type FirstActionKind = keyof typeof routes;
type Concern = { kind: FirstActionKind; task: string; why: string };
export type OnboardingFirstAction = {
  ownerId: string;
  projectId: string;
  kind: FirstActionKind;
  href: (typeof routes)[FirstActionKind];
  task: string;
  why: string;
};

const concerns = new Map<string, Concern>([
  ["I need customers", { kind: "customers", task: "Shortlist one plausible customer to learn from.", why: "A specific person is a better starting point than a broad outreach plan." }],
  ["Avoiding talking to customers", { kind: "customers", task: "Shortlist one plausible customer to learn from.", why: "A specific person is a better starting point than a broad outreach plan." }],
  ["Don't know if people want this", { kind: "experiment", task: "Draft one demand test: name the assumption and what would count as a result.", why: "Writing down the result you need makes it easier to test before building more." }],
  ["A competitor is ahead of me", { kind: "competition", task: "Compare one alternative and identify one reason a buyer might choose you.", why: "A specific difference is easier to test than a broad competitor list." }],
  ["Running out of money", { kind: "resources", task: "List your next unavoidable costs and pick one you can pause, shrink, or replace.", why: "Reducing the next expense frees room to make the next decision." }],
  ["Production costs are too high", { kind: "resources", task: "Estimate costs for one unit using what you already have, then find the biggest cost you can reduce.", why: "One unit shows which input is making production expensive." }],
  ["Not finishing things fast enough", { kind: "resources", task: "Take one unfinished deliverable and cut it down to the smallest usable version.", why: "A usable slice is easier to finish with the time and capacity you have." }],
]);
const constraints = new Map<string, Concern>([
  ["No budget for this", concerns.get("Running out of money")!],
  ["Too little time", concerns.get("Not finishing things fast enough")!],
  ["I don't have the tools or help I need", { kind: "resources", task: "List the tools and help already available, then pick one task you can finish with them.", why: "The first action should not depend on buying tools or finding someone new." }],
]);

export function hasCompetingFirstActionConcerns(worries: readonly string[]): boolean {
  return new Set(worries.flatMap(w => {
    const concern = concerns.get(w);
    return concern ? [concern.kind] : [];
  })).size > 1;
}

export function pickFirstActionConcern(worries: readonly string[]): Concern | null {
  const selected = worries.map(w => concerns.get(w)).filter((v): v is Concern => Boolean(v));
  if (hasCompetingFirstActionConcerns(worries)) return null;
  if (selected[0]) return selected[0];
  const limit = worries.map(w => constraints.get(w)).find(Boolean);
  return limit ?? null;
}

// Today already reads the new project's biggest_blocker. Persist only the
// selected, known chips; notes and account-wide history are not project facts.
export function describeFirstActionBlocker(worries: readonly string[]): string | null {
  if (!pickFirstActionConcern(worries)) return null;
  const primary = worries.find(worry => concerns.has(worry))
    ?? worries.find(worry => constraints.has(worry));
  if (!primary) return null;
  const resourceLimits = [...constraints.keys()].filter(limit => limit !== primary && worries.includes(limit));
  return [primary, ...resourceLimits].map(chip => chip + ".").join(" ");
}

export function buildFirstAction(input: {
  ownerId: string;
  projectId?: string | null;
  worries: readonly string[];
  audience?: string;
  timeMinutes?: number;
}): OnboardingFirstAction | null {
  const { ownerId, projectId, worries, timeMinutes } = input;
  if (!ownerId.trim() || !projectId?.trim()) return null;
  const concern = pickFirstActionConcern(worries);
  if (!concern) return null;
  const audience = input.audience?.replace(/\s+/g, " ").trim().slice(0, 100);
  const task = concern.kind === "customers" && audience
    ? `Shortlist one plausible customer in this audience: ${audience}.`
    : concern.task;
  const noSpend = worries.includes("No budget for this") || worries.includes("Running out of money");
  const time = typeof timeMinutes === "number" && Number.isInteger(timeMinutes) && timeMinutes >= 1 && timeMinutes <= 120
    ? ` Use up to ${timeMinutes} minutes; leave the rest for later.`
    : worries.includes("Too little time") ? " Keep it to one small step." : "";
  const availableHelp = worries.includes("I don't have the tools or help I need")
    ? " Use the tools and help you already have." : "";
  const why = concern.why + (noSpend ? " Start without spending." : "") + time + availableHelp;
  return { ownerId, projectId, kind: concern.kind, href: routes[concern.kind], task, why };
}

// This validates UI context only, not authentication or the canonical Today decision.
export function readFirstAction(value: unknown, ownerId: string, projectId: string): OnboardingFirstAction | null {
  if (!value || typeof value !== "object" || !ownerId.trim() || !projectId.trim()) return null;
  const action = value as Partial<OnboardingFirstAction>;
  if (action.ownerId !== ownerId || action.projectId !== projectId ||
    !action.kind || !Object.prototype.hasOwnProperty.call(routes, action.kind) || routes[action.kind] !== action.href ||
    typeof action.task !== "string" || !action.task.trim() || action.task.length > 240 ||
    typeof action.why !== "string" || !action.why.trim() || action.why.length > 300) return null;
  return { ownerId, projectId, kind: action.kind, href: action.href, task: action.task, why: action.why };
}
