import { z } from "zod";

const REGIONS = { us: "https://us.posthog.com", eu: "https://eu.posthog.com" } as const;
const regionSchema = z.enum(["us", "eu"]);
const projectSchema = z.string().regex(/^[1-9][0-9]{0,11}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const PostHogImport = z.object({
  region: regionSchema,
  project: projectSchema,
  token: z.string().regex(/^phx_[A-Za-z0-9_-]{12,156}$/),
}).strict();

export const PostHogSnapshotSchema = z.object({
  region: regionSchema,
  posthogProjectId: projectSchema,
  importedAt: z.string().datetime(),
  start: date,
  end: date,
  pageviews: count,
  distinctPageviewIds: count,
}).refine(s => s.distinctPageviewIds <= s.pageviews && s.start < s.end);
export type PostHogSnapshot = z.infer<typeof PostHogSnapshotSchema>;
type Result = { ok: true; snapshot: PostHogSnapshot } | { ok: false; error: "invalid" | "denied" | "unknown" };
const Results = z.object({ results: z.tuple([z.tuple([count, count])]) });

/** One bounded query against one cloud project, no raw events, URLs, properties or people. */
export async function getPostHogSnapshot(input: unknown, now = new Date()): Promise<Result> {
  const parsed = PostHogImport.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { region, project, token } = parsed.data;
  const end = now.toISOString().slice(0, 10);
  const start = new Date(Date.parse(end + "T00:00:00Z") - 7 * 86_400_000).toISOString().slice(0, 10);
  // Both dates are generated above, never supplied by the caller. Complete UTC
  // days exclude today's still-collecting data. distinct_id is aggregated only.
  const query = `SELECT count(), uniqExact(distinct_id) FROM events WHERE event = '$pageview' AND timestamp >= toDateTime('${start} 00:00:00', 'UTC') AND timestamp < toDateTime('${end} 00:00:00', 'UTC')`;
  try {
    const r = await fetch(`${REGIONS[region]}/api/projects/${project}/query/`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query, name: "BuildMind 7-day pageview snapshot" } }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return { ok: false, error: [401, 403, 404].includes(r.status) ? "denied" : "unknown" };
    const result = Results.safeParse(await r.json());
    if (!result.success) return { ok: false, error: "unknown" };
    const [[pageviews, distinctPageviewIds]] = result.data.results;
    const snapshot = PostHogSnapshotSchema.safeParse({ region, posthogProjectId: project, importedAt: now.toISOString(), start, end, pageviews, distinctPageviewIds });
    return snapshot.success ? { ok: true, snapshot: snapshot.data } : { ok: false, error: "unknown" };
  } catch {
    // Never return or log provider diagnostics; authorization information can be present.
    return { ok: false, error: "unknown" };
  }
}
