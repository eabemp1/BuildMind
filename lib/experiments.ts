/**
 * lib/experiments.ts: the Customer Experiment record. Pure and client-safe.
 * One experiment = a goal, a hypothesis, who it is for, and what really happened with each person.
 * Every event is something the founder confirmed. BuildMind never marks anything sent, replied or delivered itself,
 * and "unknown" is a normal state.
 */
export const EVENT_KINDS = ["prepared", "sent", "replied", "booked", "interview_completed", "no_reply", "blocked", "conversation", "declined", "pilot_agreed", "would_pay", "paid", "refunded", "delivered", "note", "retracted"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const DECISIONS = ["continue", "change_message", "change_audience", "test_other", "stop"] as const;
export type Decision = (typeof DECISIONS)[number];

/** corrects_id: this entry replaces an earlier one, which stays in the history. synthetic: made during a test run, never counted. */
export interface ExperimentEvent { id?: string; who: string; kind: EventKind; detail: string; created_at: string; corrects_id?: string | null; synthetic?: boolean; work_item_id?: string | null; conversation_person_id?: string | null }
/** The project milestone an experiment belongs to. Read-only here: nothing in an experiment completes a milestone. */
export interface MilestoneRef { id: string; title: string; stage: string | null; done: boolean }
export interface Experiment {
  id: string; goal: string; hypothesis: string; audience: string; plan: string;
  status: "running" | "decided" | "archived"; decision: Decision | null; decision_note: string;
  created_at: string; updated_at: string; events?: ExperimentEvent[]; stage?: string | null; project_id?: string | null; milestone_id?: string | null; milestone?: MilestoneRef | null; funnelReport?: ContactFunnelReport | null;
}

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, n) : "");

export function parseNewExperiment(b: unknown): { ok: true; value: { goal: string; hypothesis: string; audience: string; plan: string } } | { ok: false; error: string } {
  const o = (b ?? {}) as Record<string, unknown>;
  const goal = clip(o.goal, 200);
  if (goal.length < 8) return { ok: false, error: "Say what you want to find out, in a sentence." };
  return { ok: true, value: { goal, hypothesis: clip(o.hypothesis, 300), audience: clip(o.audience, 200), plan: clip(o.plan, 600) } };
}

const KEY = /^[A-Za-z0-9_-]{8,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A retry key made by the form, so pressing Save twice or a retried request cannot record the same thing twice. */
export const cleanKey = (v: unknown): string | null => (typeof v === "string" && KEY.test(v) ? v : null);
export const cleanId = (v: unknown): string | null => (typeof v === "string" && UUID_RE.test(v) ? v : null);

export function parseEvent(b: unknown): { ok: true; value: { who: string; kind: EventKind; detail: string } } | { ok: false; error: string } {
  const o = (b ?? {}) as Record<string, unknown>;
  const kind = EVENT_KINDS.find((k) => k === o.kind);
  if (!kind) return { ok: false, error: "Pick what happened." };
  const who = clip(o.who, 80);
  if (kind !== "note" && kind !== "retracted" && !who) return { ok: false, error: "Say who this was with." };
  return { ok: true, value: { who, kind, detail: clip(o.detail, 400) } };
}

export type ReceiptState = Exclude<EventKind, "note" | "retracted"> | "unknown";
export interface Receipt { who: string; state: ReceiptState; detail: string; at: string }

/**
 * The entries that count: not from a test run, not replaced by a correction, not withdrawn.
 * Everything else stays in the history, but nothing downstream (tally, plan, Coach) reads it as fact.
 */
export function effectiveEvents(events: ExperimentEvent[]): ExperimentEvent[] {
  const byId = new Map(events.flatMap((e) => e.id ? [[e.id, e] as const] : []));
  // Older clients could attach synthetic corrections to real entries (or vice versa).
  // Do not let those chains either suppress existing evidence or turn test history into live evidence.
  const live = events.filter((e) => {
    if (e.synthetic) return false;
    const seen = new Set(e.id ? [e.id] : []);
    for (let id = e.corrects_id; id;) {
      const predecessor = byId.get(id);
      if (seen.has(id) || predecessor?.synthetic) return false;
      seen.add(id);
      id = predecessor?.corrects_id;
    }
    return true;
  });
  const replaced = new Set(live.map((e) => e.corrects_id).filter((x): x is string => !!x));
  return live.filter((e) => e.kind !== "retracted" && !(e.id && replaced.has(e.id)));
}

/** One line per person: the latest thing the founder confirmed about them. */
export function receipts(events: ExperimentEvent[]): Receipt[] {
  const by = new Map<string, Receipt>();
  const ordered = effectiveEvents(events).filter((e) => e.kind !== "note" && e.who).sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const e of ordered) by.set(e.who.toLowerCase(), { who: e.who, state: e.kind as ReceiptState, detail: e.detail, at: e.created_at });
  return [...by.values()].sort((a, b) => b.at.localeCompare(a.at));
}

export const STATE_LABEL: Record<ReceiptState, string> = {
  prepared: "Prepared, not sent", sent: "Sent (you confirmed)", replied: "Replied", booked: "Call booked (not completed)", interview_completed: "Interview completed (you confirmed)", no_reply: "No reply yet", blocked: "Blocked",
  conversation: "Had a conversation", declined: "Said no", pilot_agreed: "Agreed to a pilot, not paid yet", would_pay: "Said they would pay", paid: "Paid (you reported)", refunded: "Refunded (you reported)", delivered: "Delivered", unknown: "Unknown",
};

export interface Tally {
  people: number; prepared: number; sent: number; replied: number; noReply: number; blocked: number;
  conversations: number; declined: number; pilotAgreed: number; wouldPay: number; paid: number; delivered: number; booked: number; interviewCompleted: number; refunded: number;
}
export function tally(events: ExperimentEvent[]): Tally {
  const r = receipts(events);
  const n = (s: ReceiptState) => r.filter((x) => x.state === s).length;
  // Paid and delivered are things that happened, so a later "delivered" does not erase the payment before it.
  const reached = new Map<string, Set<string>>();
  for (const e of effectiveEvents(events)) if (e.who) (reached.get(e.who.toLowerCase()) ?? reached.set(e.who.toLowerCase(), new Set()).get(e.who.toLowerCase())!).add(e.kind);
  const ever = (k: string) => [...reached.values()].filter((s) => s.has(k)).length;
  return {
    people: r.length, prepared: n("prepared"), sent: n("sent"), replied: n("replied"), noReply: n("no_reply"), blocked: n("blocked"),
    conversations: n("conversation"), declined: n("declined"), pilotAgreed: n("pilot_agreed"), wouldPay: n("would_pay"), paid: ever("paid"), delivered: ever("delivered"), booked: n("booked"), interviewCompleted: n("interview_completed"), refunded: ever("refunded"),
  };
}

/** Distinct bound tracker contacts or separate manual contact labels with explicit, effective recordings of each milestone.
 * Never infer an earlier step from a later result, or a completed interview from
 * a reply/booking/conversation. Payment/refund here are founder reports, not
 * transactions, net revenue, or verified paying customers.
 */
export interface ContactFunnel {
  drafts: number; sent: number; replied: number; booked: number;
  interviewsCompleted: number; reportedPaid: number; reportedRefunded: number;
}
export interface ContactFunnelReport {
  allTime: ContactFunnel;
  last7Days: ContactFunnel;
  pendingBooked: number;
}
const contactKey = (who: string) => who.trim().replace(/\s+/g, " ").toLowerCase();
export const stableContactKey=(e:ExperimentEvent)=>e.conversation_person_id?`tracker:${e.conversation_person_id}`:`label:${contactKey(e.who)}`;
const DAYS_7 = 7 * 86_400_000;

/** A new projection requires complete, explicitly scoped history. Callers must
 * verify the bounded exact count and owner/experiment before passing rows.
 * Missing/ambiguous lineage is unavailable rather than a fabricated zero.
 */
export function contactFunnelReport(events: ExperimentEvent[], now = Date.now()): ContactFunnelReport | null {
  if (!Array.isArray(events) || !Number.isFinite(now)) return null;
  const byId = new Map<string, ExperimentEvent>();
  const corrected = new Set<string>();
  for (const event of events) {
    if (!event?.id || byId.has(event.id) || typeof event.synthetic !== "boolean" ||
        (event.work_item_id !== null && typeof event.work_item_id !== "string") ||
        (event.conversation_person_id != null && !UUID_RE.test(event.conversation_person_id)) ||
        !Number.isFinite(Date.parse(event.created_at)) || Date.parse(event.created_at) > now ||
        !EVENT_KINDS.includes(event.kind) || typeof event.who !== "string" ||
        (event.kind !== "note" && event.kind !== "retracted" && !contactKey(event.who)) ||
        (event.corrects_id !== null && typeof event.corrects_id !== "string") ||
        (event.kind === "retracted" && !event.corrects_id)) return null;
    byId.set(event.id, event);
    if (event.corrects_id) {
      if (corrected.has(event.corrects_id)) return null;
      corrected.add(event.corrects_id);
    }
  }
  for (const event of events) {
    const seen = new Set([event.id!]);
    let successor = event;
    for (let priorId = successor.corrects_id; priorId;) {
      const prior = byId.get(priorId);
      if (!prior || seen.has(priorId) || prior.synthetic !== successor.synthetic ||
          (prior.work_item_id ?? null) !== (successor.work_item_id ?? null) ||
          (prior.conversation_person_id ?? null) !== (successor.conversation_person_id ?? null) ||
          Date.parse(prior.created_at) > Date.parse(successor.created_at)) return null;
      seen.add(priorId);
      successor = prior;
      priorId = prior.corrects_id;
    }
  }
  const live = effectiveEvents(events);
  // Never equate a manually entered label with an independently bound tracker
  // contact. An overlapping label is ambiguous unless explicitly linked.
  const trackedLabels=new Set(live.filter(e=>e.conversation_person_id&&e.who).map(e=>contactKey(e.who)));
  if(live.some(e=>!e.conversation_person_id&&e.kind!=="note"&&trackedLabels.has(contactKey(e.who))))return null;
  const count = (subset: ExperimentEvent[]): ContactFunnel => {
    const distinct = (kind: EventKind) => new Set(subset.filter(e => e.kind === kind).map(stableContactKey)).size;
    return { drafts: distinct("prepared"), sent: distinct("sent"), replied: distinct("replied"),
      booked: distinct("booked"), interviewsCompleted: distinct("interview_completed"),
      reportedPaid: distinct("paid"), reportedRefunded: distinct("refunded") };
  };
  const recent = live.filter(e => Date.parse(e.created_at) >= now - DAYS_7);
  // A booking remains a prompt to prepare only if it is the most recent
  // confirmed state for that contact. Tied contradictory records are held.
  const last = new Map<string, ExperimentEvent[]>();
  for (const e of live.filter(e => e.kind !== "note" && e.who)) {
    const key = stableContactKey(e), cur = last.get(key);
    const date = Date.parse(e.created_at), priorDate = cur ? Date.parse(cur[0].created_at) : -Infinity;
    if (date > priorDate) last.set(key, [e]);
    else if (date === priorDate) cur?.push(e);
  }
  const pendingBooked = [...last.values()].filter(group =>
    group.every(e => e.kind === "booked") && Date.parse(group[0].created_at) >= now - DAYS_7).length;
  return { allTime: count(live), last7Days: count(recent), pendingBooked };
}

/** A compact deterministic, explicitly founder-reported evidence summary. */
export function contactFunnelLine(f: ContactFunnel): string {
  return `${f.drafts} draft contacts · ${f.sent} sent · ${f.replied} replied · ${f.booked} booked · ${f.interviewsCompleted} interviews completed · ${f.reportedPaid} reported paid · ${f.reportedRefunded} reported refunded`;
}

/** Rule-based, proportionate next move. Silence is never read as "no interest". */
export function nextMove(t: Tally, funnel?: ContactFunnelReport | null): { headline: string; why: string } {
  const contacted = t.sent + t.replied + t.booked + t.interviewCompleted + t.noReply + t.conversations + t.declined + t.pilotAgreed + t.wouldPay + t.paid + t.delivered;
  if (t.people === 0) return { headline: "Add the first five people you will ask.", why: "Nothing is recorded yet. Five is enough to learn something without spamming anyone." };
  if (contacted === 0 && t.prepared > 0) return { headline: `Review and send the ${t.prepared} message${t.prepared === 1 ? "" : "s"} you prepared, then mark each one as sent.`, why: "Prepared is not sent. Nothing has reached anyone yet." };
  if (funnel && funnel.pendingBooked > 0) return { headline: "Prepare for the booked customer call. Write three interview questions and check the agreed time.", why: "A booking was recorded, not an interview or sale. Confirm whether it already happened and record what you learn." };
  if (t.refunded > 0) return { headline: "Review the reported refund and what the customer said before choosing the next test.", why: "A reported payment and a reported refund are separate facts; these are not verified transactions or net revenue." };
  if (t.interviewCompleted > 0) return { headline: "Record what you learned from the completed interview, then decide one next test.", why: "The interview was explicitly recorded as completed, not inferred from a reply or booking." };
  if (t.delivered > 0) return { headline: `${t.delivered} ${t.delivered === 1 ? "pilot has" : "pilots have"} been delivered. Ask what worked, what did not, and whether they would buy again.`, why: "Delivery is a result. Whether it repeats is the next thing to find out." };
  if (t.paid > 0) return { headline: `${t.paid} ${t.paid === 1 ? "person has" : "people have"} been reported as paying. Ask whether they would pay again, and what made them say yes.`, why: "A founder-reported payment is stronger evidence than intent, but is not an independently verified transaction." };
  if (t.pilotAgreed > 0) return { headline: `${t.pilotAgreed} agreed to a pilot but ${t.pilotAgreed === 1 ? "has" : "have"} not paid. Agree the price and the date, then ask for payment.`, why: "Agreeing is not paying. Until money moves, this is still interest." };
  if (t.wouldPay > 0) return { headline: `Ask the ${t.wouldPay} who said they would pay to pay for a small pilot now, with a price and a date.`, why: "Saying they would pay is weaker than paying. A small, real pilot shows which it is." };
  if (t.conversations > 0 && t.replied === 0) return { headline: `Write down what the ${t.conversations} ${t.conversations === 1 ? "person" : "people"} you spoke with actually said, then decide what to ask next.`, why: "A conversation is useful only once what was said is recorded." };
  if (t.replied > 0) return { headline: `Talk to the ${t.replied} ${t.replied === 1 ? "person who replied" : "people who replied"}: ask what they do today and what it costs them.`, why: "A reply is the strongest thing you have so far. Ask about the past, not about your idea." };
  if (t.declined > 0) return {
    headline: "Review why people declined before changing the next test.",
    why: `${t.declined} ${t.declined === 1 ? "person" : "people"} said no. That is evidence about these conversations, not proof that the whole audience is uninterested.`,
  };
  if (t.noReply >= 5) return { headline: "No replies recorded from five or more people. Change one thing, then ask five different people.", why: "Silence does not mean no interest. It could be the contact, the message, the timing, or the problem. Change only one of them so you can tell which." };
  if (t.sent > 0) return { headline: `Wait for replies, then ${5 - contacted > 0 ? `ask ${5 - contacted} more` : "follow up once"}.`, why: `${t.sent} still awaiting an outcome. A sent message is not evidence of rejection.` };
  if (t.noReply > 0) return { headline: `Follow up once or ask ${5 - t.noReply} more.`, why: `${t.noReply} recorded with no reply. Too few to conclude anything.` };
  return { headline: "Record what happened with each person.", why: "Only what you confirm is counted." };
}

export const DECISION_LABEL: Record<Decision, string> = {
  continue: "Keep going the same way", change_message: "Change the message", change_audience: "Ask a different audience", test_other: "Test a different problem", stop: "Stop this experiment",
};

/** A short block for Coach and the Work tools, so advice starts from what really happened. */
export function experimentBlock(e: Experiment | null): string {
  if (!e) return "";
  const evs = e.events ?? [];
  const t = tally(evs);
  const lines = [
    `CURRENT CUSTOMER EXPERIMENT (what the founder is testing, and what they confirmed happened; nothing here is guessed):`,
    `Goal: ${e.goal}`,
    e.hypothesis ? `Hypothesis: ${e.hypothesis}` : "",
    e.audience ? `Audience: ${e.audience}` : "",
    e.milestone ? `Part of milestone: "${e.milestone.title}" (${e.milestone.done ? "completed" : "not completed"}). Only the founder completes a milestone; this experiment does not.` : "",
    `People recorded: ${t.people}. Prepared: ${t.prepared}. Sent: ${t.sent}. Replied: ${t.replied}. Conversations: ${t.conversations}. Said no: ${t.declined}. Agreed to a pilot (unpaid): ${t.pilotAgreed}. Said they would pay: ${t.wouldPay}. Reported paid: ${t.paid}. Reported refunded: ${t.refunded}. Delivered: ${t.delivered}. No reply yet: ${t.noReply}. Blocked: ${t.blocked}.`,
    e.funnelReport ? `Cumulative confirmed contact labels (not verified transactions): ${contactFunnelLine(e.funnelReport.allTime)}.` : "Cumulative contact funnel: unavailable unless complete correction history is verified.",
    e.funnelReport?.pendingBooked && e.status === "running" ? "A recently recorded call booking remains open. Suggest preparing three interview questions and confirming the agreed time, or recording the outcome if it already happened. Do not infer a completed interview or payment." : "",
    e.status === "decided" && e.decision ? `Decision: ${DECISION_LABEL[e.decision]}${e.decision_note ? ` (${e.decision_note})` : ""}` : "",
    "No reply is not the same as no interest. Do not claim anyone was contacted unless it says Sent.",
  ];
  return lines.filter(Boolean).join("\n");
}

/** Founder-confirmed experiment decisions may guide a next step, never set milestone or payment state. */
export function decidedExperimentGuidance(e: Experiment, projectId: string, milestoneId: string, now = Date.now()): string {
  const decidedAt = Date.parse(e.updated_at);
  const stale = now - 30 * 86_400_000;
  if (!projectId || !milestoneId || e.project_id !== projectId || e.milestone_id !== milestoneId ||
      e.status !== "decided" || !e.decision || !Number.isFinite(decidedAt) || decidedAt < stale || decidedAt > now) return "";
  const actions: Partial<Record<Decision, string>> = {
    change_message: "Test one materially different message; keep the audience fixed.",
    change_audience: "Test one materially different audience; keep the message fixed.",
    test_other: "Test a different problem; do not rerun the previous hypothesis.",
  };
  const history = receipts((e.events ?? []).filter(event => {
    const at = Date.parse(event.created_at);
    return Number.isFinite(at) && at <= now;
  })).filter(r => Date.parse(r.at) >= stale);
  const advances = history.filter(r => (Date.parse(r.at) > decidedAt || e.decision === "continue") &&
    (r.state === "delivered" || r.state === "pilot_agreed" || r.state === "conversation" || r.state === "replied"));
  const useful = advances[0];
  const declines = history.filter(r => r.state === "declined").length;
  const unanswered = history.filter(r => r.state === "no_reply").length;
  const lines = ["FOUNDER-CONFIRMED EXPERIMENT EVIDENCE FOR THIS MILESTONE."];
  if (e.decision === "stop") {
    lines.push(useful
      ? "A customer response was recorded, but the founder stopped this experiment. Do not restart it; review the new evidence with the founder."
      : "The founder stopped this experiment. Do not restart it.");
  } else if (useful) {
    const next = useful.state === "pilot_agreed" ? "For the agreed pilot, confirm a start date and one measurable success criterion. Do not infer payment or delivery."
      : useful.state === "delivered" ? "Review delivery against the milestone's success criterion and gather the customer’s result. Do not infer payment."
      : "Use the recorded customer response to confirm the constraint and choose one next step. A response is not a sale.";
    lines.push(next);
  } else {
    const next = Object.hasOwn(actions,e.decision) ? actions[e.decision] : undefined;
    if (!next || (!declines && unanswered < 5)) return "";
    lines.push("Recorded declines: " + declines + "; recorded no replies: " + unanswered + ". Silence is not rejection.", next);
  }
  lines.push("Do not mark the milestone complete or infer willingness to pay from this evidence.");
  return lines.join("\n");
}
