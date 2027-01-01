// Synthetic snapshots for the Work screen. No transport or persisted client queue.
// scripts/check-mission-contract.mjs checks these against the pinned #269 schema.
export const channels = { email: "Email", linkedin: "LinkedIn", whatsapp: "WhatsApp", x: "X" } as const;
export type Channel = keyof typeof channels;
export type RequestScope = {
  goal: "first_customers"; channel: Channel; audience: string;
  consent: true; testOnly: true; maxSpendMicros: 0;
};
export type Candidate = {
  id: string; source: "tracker" | "saved_lead"; name: string;
  sourceUrl: string; evidence: string; draft: string;
};
export type Packet = Omit<RequestScope, "consent"> & {
  state: "needs_input" | "ready_for_review";
  sourceState: "loaded" | "bounded_sample" | "missing_context";
  candidates: Candidate[]; steps: string[]; questions: string[]; note: string;
};
export type MissionView = {
  id: string; project_id: string; request: RequestScope; revision: number; attempts: number;
  state: "queued" | "running" | "needs_input" | "ready_for_review" | "reviewed" | "expired" | "canceled";
  artifact: Packet | null; reason: "scope_changed" | "interrupted" | "expired" | null;
  created_at: string; updated_at: string; expires_at: string;
};
type Identity = { projectId: string; operationId: string };
export type MissionAction = Identity & (
  | { action: "start"; request: RequestScope }
  | { action: "cancel" | "review"; missionId: string; revision: number }
);
export const previewTools = ["existing:prospects", "existing:outreach", "existing:validation_kit"] as const;
export const samples = [
  { founder: "Ama", project: "Stockroom", audience: "Independent shop owners",
    people: ["Cedar Market", "Pine Goods"], topic: "counting stock before a reorder", clue: "restocking" },
  { founder: "Jay", project: "Classbook", audience: "After-school tutors",
    people: ["Orchid Tutors", "Elm Academy"], topic: "rescheduling a lesson", clue: "lesson changes" },
] as const;
export type Sample = typeof samples[number];
const id = (n: number) => "a0000000-0000-4000-8000-" + String(n).padStart(12, "0");

export function scope(audience: string, channel: Channel): RequestScope {
  return { goal: "first_customers", channel, audience: audience.trim(), testOnly: true, maxSpendMicros: 0, consent: true };
}

// Step through fixed examples by hand. No clock, polling, execution or simulated network.
export function snapshot(sample: Sample, request: RequestScope, index: number, state: MissionView["state"]): MissionView {
  const project = samples.indexOf(sample) + 1;
  if (!project || !request.audience.trim() || request.audience.length > 160) throw new Error("Missing example scope");
  const ready = state === "ready_for_review" || state === "reviewed";
  const revision = state === "queued" ? 0 : state === "running" ? 1 : state === "reviewed" ? 3 : 2;
  const created = Date.UTC(2027, 0, 1, 9, index * 5);
  const stamp = (minutes: number) => new Date(created + minutes * 60000).toISOString();
  const artifact: Packet | null = ready || state === "needs_input" ? {
    channel: request.channel, goal: request.goal, audience: request.audience, testOnly: true, maxSpendMicros: 0,
    state: ready ? "ready_for_review" : "needs_input", sourceState: "loaded",
    candidates: ready ? sample.people.map((name, i) => ({
      name, id: id(project * 10 + i), source: i ? "saved_lead" : "tracker",
      sourceUrl: "https://example.test/" + sample.project.toLowerCase() + "/" + (i + 1),
      evidence: i ? "A saved directory entry mentions " + sample.clue + "." : "A tracker note mentions " + sample.clue + ".",
      draft: "Hi " + name + " team, I’m learning about " + sample.topic + ". Could you walk me through the last time you did this? A quick reply would help."
    })) : [],
    questions: ["When was the last time you dealt with " + sample.topic + "?", "What did you do first?", "Where did you lose time, if anywhere?", "What have you tried changing since then?"],
    steps: ready ? ["Check each source and audience fit.", "Choose a message and review the interview guide."] :
      ["No suitable source in this sample. Cancel and start again with a sourced example."],
    note: "Fictional sources only. Check audience fit and permission before any contact."
  } : null;
  return { id: id(project * 100000 + index), project_id: id(project), request, state, revision, artifact,
    attempts: state === "queued" ? 0 : 1, reason: state === "expired" ? "expired" : null,
    created_at: stamp(0), updated_at: stamp(state === "expired" ? 1440 : revision), expires_at: stamp(1440) };
}

// Test vectors only. A future live client must supply and retain a unique operation ID per intent.
export function exampleAction(view: MissionView, action: MissionAction["action"], operationId: string): MissionAction {
  const keys = { projectId: view.project_id, operationId };
  if (action === "start" && view.state === "queued") return { ...keys, action, request: view.request };
  const open = ["queued", "running", "needs_input", "ready_for_review"].includes(view.state);
  if ((action === "cancel" && open) || (action === "review" && view.state === "ready_for_review"))
    return { ...keys, action, missionId: view.id, revision: view.revision };
  throw new Error("Action unavailable");
}
