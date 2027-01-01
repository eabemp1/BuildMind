import type { SampleStage } from "./stageSample";

export const AUDIENCE_LIMIT = 80;
export const GOAL_LIMIT = 140;
export const EXAMPLE_AUDIENCE = "Independent tutors";

export const KIT: Record<SampleStage, { title: string; goal: string }> = {
  Idea: { title: "Customer interview guide", goal: "How tutors reschedule a missed lesson" },
  Validation: { title: "One-person trial test", goal: "Whether a tutor will try a new booking flow" },
  Launch: { title: "Launch invitation", goal: "Can a student rebook a lesson without help?" },
  Growth: { title: "Channel experiment", goal: "Do tutor group referrals lead to a first booking?" },
  Revenue: { title: "Pricing conversation", goal: "What is a recovered lesson worth to a tutor?" },
};

// Keep the editable text as plain text, including literal dollar signs and angle
// brackets. Bound pasted input without leaving half a surrogate pair.
export function limitField(input: string, limit: number): string {
  return input.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
}

export function customerKit(stage: SampleStage, audience = "", goal = ""): string {
  const who = limitField(audience, AUDIENCE_LIMIT).trim().replace(/\s+/gu, " ");
  const topic = limitField(goal, GOAL_LIMIT).trim().replace(/\s+/gu, " ");
  const group = who || EXAMPLE_AUDIENCE;
  // Never mix a visitor's own audience with an unrelated tutor scenario.
  const focus = topic || (who ? {
    Idea: "How people handle this task today",
    Validation: "Whether someone will commit to a trial this week",
    Launch: "Can a first-time user finish the main task without help?",
    Growth: "Which introductions lead to a first use?",
    Revenue: "What outcome is worth paying for?",
  }[stage] : KIT[stage].goal);
  const brief = "Audience: " + group + "\nLearning goal: " + focus;
  switch (stage) {
    case "Idea":
      return brief + `

Ask one person about a recent example.

1. Walk me through the last time this came up.
2. What did you do first? What happened next?
3. What tools or people did you rely on?
4. What took the most time, if anything?
5. What did you do the next time it happened?`;
    case "Validation":
      return brief + `

Test with one person who has faced this problem recently.

Ask: “Could we try a ten-minute walkthrough this week? Bring one real example. Would Tuesday or Thursday work?”

Before the call, choose one task they can try unaided. Record the date they choose, then whether they attempt the task.

Decision: If they try it, inspect where they pause. If they decline, ask what got in the way. Leave silence unresolved.`;
    case "Launch":
      return `Hi! I’m inviting a few people to try the first version of my product.\n\nWho it’s for: ${group}

Could you try it for five minutes using a real example? Here’s the link: [product link]

What I’m trying to learn: ${focus}

Please tell me the first step where you paused, or what you finished if it went smoothly. A short reply is enough. Thank you!`;
    case "Growth":
      return brief + `

Channel: One community where this audience already asks for help.
Window: 48 hours. Ask permission before sharing.

Try this message with three relevant people:
“I’m offering a five-minute walkthrough using your own example. Would you like to try it this week?”

Record: __ invited / __ replied / __ started / __ finished the first task.

If anyone finishes, repeat once with the same offer. If nobody replies, ask one member how they find help before changing channels.`;
    case "Revenue":
      return brief + `

Ask an existing user:
1. What changed the last time you used this?
2. What did you use before, and what did it cost in time or money?
3. Who decides whether to pay for a tool like this?
4. At [amount] per [period] for [specific outcome], how would you decide whether to buy?

Note their exact objection or next step. Record a payment only after it is confirmed.`;
  }
}
