/**
 * lib/work/engine.ts — the server half of the work engine: load the founder's project, ask the writer,
 * check the result. Pure logic lives in lib/work/shape.ts.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { callModelJSON } from "@/lib/ai-providers";
import { unsupportedNumbers, type ProjectCtx } from "@/lib/distribution/engine";
import type { WorkSpec } from "@/lib/work/registry";
import { inventedExperience, inventedTerms, scrubPrivacyPromises } from "@/lib/prep/experienceGuard";
import { buildPrompt, draftProblems, normalizeWork, readRefined, refinePrompt, revisePrompt, type WorkResult } from "@/lib/work/shape";
import { loadWorkContext } from "@/lib/work/context";
import { freeIfZeroBudget, loadConstraints, type Constraints } from "@/lib/constraints";

/** Privacy and data-handling statements are the founder's to make: replaced with a marker unless they wrote them. */
export function scrubWork(w: WorkResult | null, allowed: string, limits: Constraints | null = null): WorkResult | null {
  if (!w) return w;
  const fix = (t: string) => scrubPrivacyPromises(t, allowed);
  // A founder with no money to spend is never handed a paid step as a plan item.
  const step = (t: string) => freeIfZeroBudget(t, limits);
  return {
    ...w,
    summary: fix(w.summary),
    variants: w.variants.map((v) => ({ ...v, text: fix(v.text) })),
    sections: w.sections.map((x) => ({ ...x, body: x.body ? fix(x.body) : x.body, bullets: x.bullets?.map((b) => step(fix(b))) })),
  };
}

export async function generateWork(
  admin: SupabaseClient,
  userId: string,
  input: { spec: WorkSpec; values: Record<string, string>; projectId: string; project: ProjectCtx; voice?: string; founderName?: string },
): Promise<WorkResult | null> {
  const project = input.project; // Authorized, exact scope from the caller; never fall back to another project.
  const [context, limits] = await Promise.all([loadWorkContext(admin, userId, input.projectId), loadConstraints(admin, userId)]);
  const prompt = buildPrompt(input.spec, input.values, project, input.voice ?? "", input.founderName ?? "", context);
  const deadlineMs = Date.now() + 45_000;
  const opts = { maxTokens: input.spec.shape === "sections" ? 2600 : 1800, role: "reasoning" as const, deadlineMs, feature: "work" };
  let raw: unknown;
  try {
    raw = await callModelJSON<unknown>([{ role: "user", content: prompt }], opts);
  } catch {
    // A cut-off or malformed reply: one more try with more room, if there is time left, before giving up.
    if (deadlineMs - Date.now() < 20_000) return null;
    try { raw = await callModelJSON<unknown>([{ role: "user", content: prompt }], { ...opts, maxTokens: opts.maxTokens + 1000 }); } catch { return null; }
  }
  const allowed = [...Object.values(input.values), project.name, project.description, project.problem, project.targetUsers].join(" ");
  const first = scrubWork(normalizeWork(raw, input.spec, allowed, unsupportedNumbers), allowed, limits);
  if (!first) return null;

  // One fix-up pass when the draft has problems a second look can fix. If it fails, the first draft stands.
  const problems = draftProblems(first, input.spec, allowed, project.stage);
  if (problems.length > 0 && Date.now() < deadlineMs - 12_000) {
    try {
      const fixedRaw = await callModelJSON<unknown>([{ role: "user", content: revisePrompt(JSON.stringify(raw), input.spec, problems) }], { ...opts, feature: "work_revise" });
      const fixed = scrubWork(normalizeWork(fixedRaw, input.spec, allowed, unsupportedNumbers), allowed, limits);
      if (fixed && draftProblems(fixed, input.spec, allowed, project.stage).length < problems.length) return fixed;
    } catch { /* keep the first draft */ }
  }
  return first;
}

export async function refineText(text: string, instruction: string): Promise<string | null> {
  try {
    const raw = await callModelJSON<unknown>([{ role: "user", content: refinePrompt(text, instruction) }], { maxTokens: 1800, prefer: "gemini", geminiTimeoutMs: 14_000, feature: "work_refine" });
    const refined = readRefined(raw);
    // A rewrite may reshape the text but must not add experience or terms the original did not have.
    if (refined && (inventedExperience(refined, text).length || inventedTerms(refined, text).length)) return null;
    return refined;
  } catch { return null; }
}
