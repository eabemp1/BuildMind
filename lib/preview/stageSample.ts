/** Fixed, free examples. These are not personalized predictions, generated tasks, or market evidence. */
export const SAMPLE_STAGES = ["Idea", "Validation", "Launch", "Growth", "Revenue"] as const;
export type SampleStage = (typeof SAMPLE_STAGES)[number];
export type StageSample = { action: string; why: string; draftLabel: string; draft: string; evidence: string };

export const STAGE_SAMPLES: Record<SampleStage, StageSample> = {
  Idea: {
    action: "Ask one potential customer about the last time they faced your problem.",
    why: "Past behavior tells you more than asking whether someone likes your idea.",
    draftLabel: "Interview invitation",
    draft: "Hi [name], I'm exploring how [audience] handles [problem]. Could I ask you about the last time it happened and what you did? It would take 10 minutes.",
    evidence: "Write down their actual workaround and one thing that was difficult. An invitation alone is not validation.",
  },
  Validation: {
    action: "Test whether one potential customer will commit to a short trial.",
    why: "A concrete commitment is a stronger signal than general interest.",
    draftLabel: "Trial invitation",
    draft: "Hi [name], you mentioned [problem]. I'm testing a way to make that easier. Would you be willing to try [small prototype or demo] this week and tell me what works and what doesn't?",
    evidence: "Record whether they agreed to a specific time, declined, or did not reply. Keep these outcomes separate.",
  },
  Launch: {
    action: "Invite one person from your target audience to use your working product.",
    why: "Watching someone reach (or miss) the intended outcome reveals what to improve first.",
    draftLabel: "Product invitation",
    draft: "Hi [name], I've launched [product] to help [audience] with [problem]. Would you try [link] and tell me whether you can [intended outcome] without help?",
    evidence: "Record whether they reached the intended outcome and where they got stuck. A link click is not activation.",
  },
  Growth: {
    action: "Run one small acquisition test in a channel your customers already use.",
    why: "A narrowly defined audience and message make the next channel decision easier.",
    draftLabel: "Channel test plan",
    draft: "Audience: [specific customer]\nChannel: [one relevant community or channel]\nMessage: [problem and useful offer]\nTest: share with 3 suitable people where outreach is welcome.\nMeasure: replies, trials started, and completed first actions separately.",
    evidence: "Record actual replies and trial starts, including zero. Repeat only what shows a useful signal.",
  },
  Revenue: {
    action: "Ask one existing user about the outcome they value and what would make paying worthwhile.",
    why: "Learn what they would pay for before changing your price or plan.",
    draftLabel: "Value conversation",
    draft: "Hi [name], what has [product] helped you accomplish so far? What would make it useful enough to pay for regularly? Would [one clear offer] solve that need, or is something missing?",
    evidence: "Record their specific response and any actual purchase separately. Willingness to pay is not revenue.",
  },
};
