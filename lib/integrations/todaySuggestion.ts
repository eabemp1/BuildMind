/** Deterministic and intentionally narrow: a missing source should change the current task, not complete a setup list. */
export type ConnectorNeed = "search_console" | "github" | "linear" | "notion" | "payments";

const SIGNALS: Record<ConnectorNeed, RegExp> = {
  search_console: /\b(?:search console|seo|organic search|search (?:title|traffic|impressions|rankings?)|click.?through from search)\b/i,
  github: /\b(?:github|(?:merged|recent|open) pull requests?|commit history|git commits?)\b/i,
  linear: /\blinear\b.{0,35}\b(?:ticket|issues?|sprint|backlog)\b|\b(?:ticket|issues?|sprint|backlog)\b.{0,35}\blinear\b/i,
  notion: /\bnotion\b.{0,35}\b(?:notes?|decisions?|roadmap|database|plan|tasks?)\b|\b(?:notes?|decisions?|roadmap|database|plan|tasks?)\b.{0,35}\bnotion\b/i,
  payments: /\b(?:paying customers|paid orders|payments? received|payment history|mrr|monthly recurring revenue|actual revenue|revenue figures)\b/i,
};

export function needsConnector(task: string): ConnectorNeed | null {
  const action = task.trim();
  if (!action || /\b(?:do not|don't|without|skip)\b.{0,30}\b(?:connect\w*|integrat\w*)\b/i.test(action)) return null;
  const matches = (Object.keys(SIGNALS) as ConnectorNeed[]).filter((provider) => SIGNALS[provider].test(action));
  return matches.length === 1 ? matches[0] : null;
}

export interface ConnectorStatus {
  searchConsole?: boolean;
  github?: boolean;
  linear?: boolean;
  notion?: boolean;
  stripe?: boolean;
  polar?: boolean;
  paystack?: boolean;
  revenueManual?: boolean;
  suggestionReady?: Partial<Record<ConnectorNeed, boolean>>;
}

interface Suggestion {
  title: string;
  access: string;
  label: string;
  href: string;
}

const SUGGESTIONS: Record<ConnectorNeed, Suggestion> = {
  search_console: {
    title: "See which searches are missing clicks",
    access: "Search Console shows which queries get impressions but few clicks. BuildMind reads search performance, not your site content.",
    label: "Connect Search Console",
    href: "/api/integrations/search-console/connect?return=/today",
  },
  github: {
    title: "Start from what actually shipped",
    access: "BuildMind uses recent commit activity and merged pull request titles from the repository you choose.",
    label: "Connect GitHub",
    href: "/api/integrations/github/connect?return=/today",
  },
  linear: {
    title: "Start with the issues already assigned to you",
    access: "BuildMind reads your assigned Linear issues so it can avoid suggesting work you’re already tracking.",
    label: "Connect Linear",
    href: "/api/integrations/linear/connect?return=/settings",
  },
  notion: {
    title: "Bring the relevant Notion tasks into the picture",
    access: "Choose the Notion database BuildMind should read for open tasks.",
    label: "Connect Notion",
    href: "/api/integrations/notion/connect?return=/settings",
  },
  payments: {
    title: "Use real payment totals for this task",
    access: "Add your own totals or choose your payments app. BuildMind won’t assume you have zero sales if you skip.",
    label: "Add payment context",
    href: "/settings?tab=integrations#payment-apps",
  },
};

export function availableConnectorSuggestion(need: ConnectorNeed, status: ConnectorStatus | null): Suggestion | null {
  if (status?.suggestionReady?.[need] !== true) return null;
  const existing = need === "search_console" ? status.searchConsole
    : need === "payments" ? status.stripe || status.polar || status.paystack || status.revenueManual
    : status[need];
  return existing ? null : SUGGESTIONS[need];
}
