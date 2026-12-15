/**
 * app/api/ai/break-public/route.ts
 *
 * Public-safe Break My Startup endpoint — no userId/auth required.
 * Rate-limited by IP to prevent abuse (5 calls per IP per hour).
 * Used by /break landing page to deliver the viral entry experience.
 */

import { NextResponse } from "next/server";
import { groqJSON } from "@/app/api/ai/_utils";
import { getClientIp, rateLimitAsync } from "@/lib/server/rateLimit";
import { webSearch } from "@/lib/search";
import { publicBreakAllowed, recordCall } from "@/lib/server/aiBudget";
import { quickBreakSignal, withinQuickBreakBudget, type QuickBreakScope } from "@/lib/server/breakQuickBudget";
import { getRouteUser } from "@/app/api/ai/_planCheck";
import { liveAllowedFor } from "@/lib/break/frontDoor";
import { readFirstTask, type FirstTask } from "@/lib/break/firstTask";
import { DIMENSION_GUIDE, computeSurvival, normalizeSignals, previewScore, previewSignals, weakestTest } from "@/lib/breakScore";

// FIX: this used to hit DDG lite directly with no fallback — DDG's HTML
// structure breaks often and returns junk/empty results with nothing to
// fall back to. Now delegates to lib/search.ts's waterfall, which tries
// Tavily first (reliable, structured) and only touches DDG as a last resort.
export const runtime = "nodejs";
export const maxDuration = 60;
const QUICK_MS = 55_000;
const SEARCH_MS = 12_000;
const retry = () => NextResponse.json({ success: false, status: "retry", error: "The quick analysis did not finish. Your inputs are still here. Try again." }, { status: 503 });

async function scrapeCompetitors(query: string, scope: QuickBreakScope): Promise<{ titles: string; scraped: boolean; links: { title: string; url: string }[] }> {
  try {
    const response = await webSearch(query, 4, { sourcesOnly: true, scope });
    const seen = new Set<string>();
    const links: { title: string; url: string }[] = [];
    for (const r of response.results) {
      try {
        const u = new URL(r.url);
        if (!/^https?:$/.test(u.protocol) || seen.has(u.hostname)) continue;
        seen.add(u.hostname);
        links.push({ title: String(r.title || u.hostname).slice(0, 90), url: u.toString() });
      } catch { /* skip bad url */ }
    }
    const scraped = response.scraped && links.length > 0;
    return { titles: scraped ? links.map(link => link.title).join(", ") : "", scraped, links: scraped ? links.slice(0, 4) : [] };
  } catch { return { titles: "", scraped: false, links: [] }; }
}

export async function POST(request: Request) {
  try {
    return await withinQuickBreakBudget(QUICK_MS, scope => runQuick(request, scope), request.signal);
  } catch {
    return retry();
  }
}

async function runQuick(request: Request, scope: QuickBreakScope) {
  const limit = await rateLimitAsync(`break-public:${getClientIp(request)}`, 5, 60 * 60 * 1000, { failClosed: true });
  quickBreakSignal(scope);
  if (!limit.ok) {
    return NextResponse.json({ success: false, error: "Rate limit reached. Try again in an hour." }, { status: 429 });
  }

  const body = await request.json().catch(() => ({}));
  quickBreakSignal(scope);
  const idea    = String(body?.idea ?? "").trim().slice(0, 800);
  const users   = String(body?.targetUsers ?? "").trim().slice(0, 200);
  const problem = String(body?.problem ?? "").trim().slice(0, 400);

  if (!idea || idea.length < 10) {
    return NextResponse.json({ success: false, error: "Describe your startup idea (at least 10 characters)." }, { status: 400 });
  }

  // Daily abuse caps: per IP (on top of the hourly limit above) and for the
  // whole public page. Past a cap, or when global AI load is high, visitors
  // still get the no-AI preview instead of an error. Anonymous traffic must
  // never be able to starve signed-in users of AI capacity.
  const dayLimit = await rateLimitAsync(`break-public-day:${getClientIp(request)}`, 12, 24 * 60 * 60 * 1000, { failClosed: true });
  quickBreakSignal(scope);
  const gate = dayLimit.ok ? await publicBreakAllowed() : { live: false, why: "daily_cap" as const };
  quickBreakSignal(scope);
  // The live run spends search and AI credit, so it needs an account. Everyone else gets the instant preview.
  const signedIn = Boolean(await getRouteUser());
  quickBreakSignal(scope);
  const needsAccount = !liveAllowedFor(signedIn, process.env.BREAK_PUBLIC_LIVE);
  const live = gate.live && !needsAccount;

  if (!live) {
    const signals = previewSignals(idea, users, problem);
    return NextResponse.json({ success: true, status: "preview", preview: true, needsAccount, competitors_scraped: false, data: {
      verdict: "A wording-only preview. No live assessment or competitor scan ran.",
      kill_reasons: [],
      survive_reasons: [],
      brutal_advice: weakestTest(signals).test,
      survival_probability: previewScore(idea, users, problem),
      differentiation_plan: [],
      weakest: weakestTest(signals),
      signals,
    } });
  }

  // A slow or unavailable optional search does not erase the remaining model budget.
  const scrapeResult = await withinQuickBreakBudget(SEARCH_MS, searchScope => scrapeCompetitors(`${idea} startup tool software`, searchScope), undefined, scope)
    .catch(() => ({ titles: "", scraped: false, links: [] }));
  quickBreakSignal(scope);
  const competitors = scrapeResult.titles;

  const systemPrompt = `You are a brutally honest startup advisor. Return ONLY valid JSON with exactly these keys:
{
  "verdict": "2-3 blunt sentences assessing this specific idea",
  "kill_reasons": ["reason 1 (specific, not generic)", "reason 2", "reason 3"],
  "survive_reasons": ["reason 1", "reason 2"],
  "brutal_advice": "the single most important thing to do right now — specific to this idea",
  "signals": { "problem_severity": 0-5, "target_clarity": 0-5, "demand_evidence": 0-5, "differentiation": 0-5, "reachability": 0-5, "monetization": 0-5, "feasibility": 0-5 },
  "differentiation_plan": ["specific edge 1", "how to position differently", "one action in 30 days"],
  "first_task": { "task": "...", "message": "..." }
}

Rules:
- signals: ${DIMENSION_GUIDE}
  Do not output a percentage; the score is computed from these ratings. Different ideas must get different ratings.
- kill_reasons: must be SPECIFIC to this idea, not generic startup clichés
- brutal_advice: one concrete action, not platitudes
- differentiation_plan: reference only the supplied competitor link titles as unverified leads, if found
- Base claims on the founder's input. Never invent competitor names, research, traction, or demand. If no links were supplied, give hypotheses to test, not statements about the market.
- first_task.task: ONE action the founder can finish in 30 minutes with a phone and no tools, that shows whether people really have this problem. One sentence, under 30 words, everyday words. Ask or watch a real person; never research, code, scraping or building. Use the real people and place from the idea, and never invent a city.
- first_task.message: the message to send that person to start that conversation. 2 to 4 short sentences, plain and warm, one question at the end, use [name] for their name and no other placeholder. Never paste the founder's idea text into it word for word.
No preamble. No markdown. Only JSON.`;

  const userPrompt = `Idea: ${idea}
${users ? `Target users: ${users}` : ""}
${problem ? `Problem being solved: ${problem}` : ""}
${competitors ? `Possible competitor links from search (not verified market evidence): ${competitors}` : "The quick search did not return usable links; this does not mean there are no competitors."}

Analyze this startup idea ruthlessly. Be specific to what was described, not generic.`;

  await recordCall("public");
  quickBreakSignal(scope);
  type LiveAnswer = { verdict?: string; kill_reasons?: string[]; survive_reasons?: string[]; brutal_advice?: string; signals?: unknown; differentiation_plan?: string[]; first_task?: unknown };
  const ai = await groqJSON<LiveAnswer>(systemPrompt, userPrompt, { temperature: 0.1, quickScope: scope });
  quickBreakSignal(scope);
  const signals = normalizeSignals(ai?.signals);
  const strings = (v: unknown, limit: number) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && Boolean(x.trim())).slice(0, limit) : [];
  const killReasons = strings(ai?.kill_reasons, 4);
  if (typeof ai?.verdict !== "string" || !ai.verdict.trim() || typeof ai.brutal_advice !== "string" || !ai.brutal_advice.trim() || !killReasons.length || !signals) return retry();

  const complete = scrapeResult.links.length > 0;
  return NextResponse.json({
    success: true, status: complete ? "complete" : "partial", preview: false, needsAccount,
    competitors_scraped: complete,
    data: {
      verdict: ai.verdict,
      kill_reasons: killReasons,
      survive_reasons: strings(ai.survive_reasons, 3),
      brutal_advice: ai.brutal_advice,
      survival_probability: computeSurvival(signals, `${idea} ${users} ${problem}`),
      differentiation_plan: strings(ai.differentiation_plan, 3),
      weakest: weakestTest(signals),
      signals,
      first_task: readFirstTask(ai.first_task) ?? undefined,
      ...(complete ? { competitor_links: scrapeResult.links } : {}),
    },
  });
}
