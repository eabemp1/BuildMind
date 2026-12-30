/** Client-safe agent names/descriptions only; no provider or database imports. */
export type AgentType = "research" | "validation" | "competitor";
export const AGENT_IDENTITY = {
  research: {
    name:        "Research Agent",
    tagline:     "Market research, industry trends, user sentiment",
    description: "Analyses market size, demand patterns, existing solutions, and user sentiment across the problem space. Produces a research report with confidence scores.",
    currentAction: [
      "Analysing market demand patterns…",
      "Reviewing industry trends…",
      "Mapping user sentiment signals…",
      "Synthesising research findings…",
    ],
  },
  validation: {
    name:        "Validation Agent",
    tagline:     "Assumption testing, pain point analysis, pivot indicators",
    description: "Tests the founder's core assumptions against evidence. Finds proof or disproof of user pain, willingness to pay, and problem urgency.",
    currentAction: [
      "Testing core assumptions…",
      "Analysing pain point evidence…",
      "Checking willingness to pay signals…",
      "Evaluating pivot indicators…",
    ],
  },
  competitor: {
    name:        "Competitor Agent",
    tagline:     "Competitor tracking, positioning gaps, launch monitoring",
    description: "Maps the competitive landscape, identifies gaps in existing solutions, and detects whether incumbents block entry or leave room for a wedge.",
    currentAction: [
      "Mapping the competitive landscape…",
      "Identifying positioning gaps…",
      "Analysing competitor weaknesses…",
      "Detecting market entry opportunities…",
    ],
  },
} as const;
