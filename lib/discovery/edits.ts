import type { MarketRoute } from "./types";

export type Edit = { routeId: string; key: "buyer" | "user" | "payer" | "geography" | "businessType" | "workflow"; value: string };

export function applyEdits(routes: MarketRoute[], edits: Edit[]): MarketRoute[] {
  return routes.map((r) => {
    const mine = edits.filter((e) => e.routeId === r.id);
    if (!mine.length) return r;
    const assumptions = r.assumptions.filter((a) => !mine.some((e) => e.key === a.key));
    for (const e of mine) assumptions.push({ key: e.key, value: e.value, source: "founder", editable: true });
    const get = (k: string, fallback: string) => mine.find((e) => e.key === k)?.value ?? fallback;
    // An edited answer settles the question that was asked for it.
    const answered = mine.some((e) => e.key === r.question?.key || (r.question?.key === "buyer" && (e.key === "user" || e.key === "buyer")));
    return { ...r, assumptions, segment: get("buyer", get("user", r.segment)), user: get("user", r.user), payer: get("payer", r.payer), workflow: mine.find((e) => e.key === "workflow")?.value ?? r.workflow, question: answered ? null : r.question };
  });
}


/** What a research result is about: the route and the assumptions it was researched under. A result applies only while this is unchanged. */
export function routeFingerprint(r: Pick<MarketRoute, "id" | "segment" | "geography" | "workflow" | "payer">): string {
  return JSON.stringify([r.id, r.segment, r.geography, r.workflow, r.payer]);
}
