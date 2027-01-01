import { isTestRun } from "@/lib/testMode";

export type MirrorRow = Record<string, any>;
export type MirrorStat = { label: string; completed: number; total: number };
export function validateMirrorRows(rows: unknown, count: number | null, owner: string, project: string | null, max: number): MirrorRow[] {
  if (!Array.isArray(rows) || count !== rows.length || rows.length > max) throw new Error("incomplete_mirror_evidence");
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || ids.has(row.id) || row.user_id !== owner || (project && row.project_id !== project)) throw new Error("invalid_mirror_scope");
    ids.add(row.id);
  }
  return rows.filter(r => !isTestRun(r.note) && !isTestRun(r.today_action));
}

const categories = new Set(["outreach","technical","content","admin","research","revenue"]);
export function compareMirrorEvidence(founder: MirrorStat[], behavioral: MirrorStat[] | null, sampleSize: number) {
  const unavailable = { status: "unavailable" as const, compared: 0, differences: [] as string[] };
  if (!behavioral) return unavailable;
  const index = (rows: MirrorStat[]) => {
    const map = new Map<string, MirrorStat>();
    for (const r of rows) {
      if (!categories.has(r.label)) continue;
      if (map.has(r.label) || !Number.isInteger(r.total) || !Number.isInteger(r.completed) || r.total < 2 || r.completed < 0 || r.completed > r.total || r.total > sampleSize) return null;
      map.set(r.label,r);
    }
    return map;
  };
  const left=index(founder), right=index(behavioral);
  if (!left || !right) return unavailable;
  let compared=0;
  const differences:string[]=[];
  for (const [label,a] of left) {
    const b=right.get(label);
    if (!b) continue;
    compared++;
    if (a.completed!==b.completed || a.total!==b.total) differences.push(`For ${label}, the intelligence view counted ${a.completed} of ${a.total} reports as completed; the behavioral view counted ${b.completed} of ${b.total}. This is a model disagreement, not a personality conclusion.`);
  }
  return { status: compared ? "compared" as const : "insufficient" as const, compared, differences };
}
