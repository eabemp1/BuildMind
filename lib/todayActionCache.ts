import { timeLabel } from "@/lib/today/minutes";
import { buildPersonalizedTodayDraft } from "@/lib/todayDrafts";
import type { summarizeFounderIntelligenceForClient } from "@/lib/founderIntelligence";

export type TodayActionData = {
  action: string;
  /** Full reflexion output body — 3-5 sentences. Separate from the short card title. */
  body?: string;
  platform: string;
  target_user: string;
  message: string;
  why: string;
  time: string;
  stage?: string;
  isAI?: boolean;
  reflexion?: {
    verdict: string;
    criticPersona: string;
    rationale: string;
    loopRan: boolean;
    pipeline?: string;
    passedCritic: boolean;
    lastReflectionUsed: boolean;
    lastReflectionSummary?: string;
    /** True when the pre-screen gate rejected the AI's own composition and
     *  the deterministic buildFallback() template shipped instead — see
     *  the hard pre-screen gate in today-action/stream/route.ts. If this
     *  is true on most/all days, generation is silently degrading to the
     *  same fallback template every time, which would explain repeated
     *  identical task text independent of any candidate-scoring fix. */
    wasHardFallback?: boolean;
    hardFallbackReasons?: string[];
  };
  reflexion_status?: string;
  /** Founder Intelligence summary + recommendation identity attached to
   *  this cached action — same shape today-action/route.ts and
   *  today-action/stream/route.ts already return to the client, cached
   *  alongside the action so a reload/rehydration doesn't lose the
   *  recommendation identity needed to attribute a later reflection. */
  intelligence?: (ReturnType<typeof summarizeFounderIntelligenceForClient> & { recommendation_id?: string | null }) | undefined;
};

export type TodayActionCache = {
  date: string;
  projectId: string;
  stage: string;
  data: TodayActionData;
  generatedAt: string;
  source: "overnight" | "today-action";
  /** How many times this exact task has been served without a matching reflection. */
  shown_count?: number;
  /** Set only on a task the founder approved from Discovery: the approval that wrote it. Any other writer replaces the whole value, which clears it. */
  discoveryApproval?: string;
};

type ProjectLike = {
  id: string;
  name?: string | null;
  title?: string | null;
  target_users?: string | null;
  problem?: string | null;
  description?: string | null;
};

type SupabaseAdminLike = {
  from: (table: string) => {
    upsert: (
      rows: Record<string, unknown> | Array<Record<string, unknown>>,
      options?: { onConflict?: string },
    ) => PromiseLike<{ error?: { message?: string } | null }>;
  };
};

function inferPlatform(action: string): string {
  const lower = action.toLowerCase();
  if (lower.includes("linkedin")) return "LinkedIn";
  if (lower.includes("whatsapp")) return "WhatsApp";
  if (lower.includes("email")) return "Email";
  if (lower.includes("twitter") || lower.includes("x/")) return "Twitter/X";
  if (lower.includes("reddit")) return "Reddit";
  if (lower.includes("call")) return "Phone call";
  if (lower.includes("screen share")) return "Screen share";
  return "LinkedIn or WhatsApp";
}

function inferTargetUser(action: string, explicitTargetUsers: string): string {
  if (explicitTargetUsers.trim()) return explicitTargetUsers.trim();
  const match = action.match(/\b(?:to|with|call|message|dm|email|post to)\s+(?:\d+\s+)?(.+?)(?:\s+(?:on|via|today|who|and|about)|[.,-]|$)/i);
  return match?.[1]?.trim() || "people in your target segment";
}

function localDateKey(timezoneOffset = 0, now = new Date()): string {
  return new Date(now.getTime() + timezoneOffset * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function buildTodayActionCacheFromBriefing(input: {
  briefing: { action: string; risk?: string | null };
  project: ProjectLike;
  stage: string;
  date?: string;
  timezoneOffset?: number;
}): TodayActionCache {
  const title = input.project.name ?? input.project.title ?? "";
  const targetUsers = input.project.target_users ?? "";
  const problem = input.project.problem ?? "";
  const fallback = {
    action: input.briefing.action,
    platform: inferPlatform(input.briefing.action),
    target_user: inferTargetUser(input.briefing.action, targetUsers),
    message: "",
    why: input.briefing.risk
      ? `Because today's biggest risk is: ${input.briefing.risk}`
      : `Because this is the highest-leverage move for your ${input.stage} stage right now.`,
    time: timeLabel(input.briefing.action), // was a fixed "30-60 minutes" whatever the task said
  };

  const data: TodayActionData = {
    ...fallback,
    message: buildPersonalizedTodayDraft(input.briefing.action, fallback, {
      title,
      targetUsers,
      problem,
      stage: input.stage,
    }),
    stage: input.stage,
    isAI: true,
    reflexion: {
      verdict: "pass",
      criticPersona: "Overnight Reflexion",
      rationale: fallback.why,
      loopRan: true,
      passedCritic: true,
      lastReflectionUsed: false,
    },
    reflexion_status: "precomputed",
  };

  return {
    date: input.date ?? localDateKey(input.timezoneOffset),
    projectId: input.project.id,
    stage: input.stage,
    data,
    generatedAt: new Date().toISOString(),
    source: "overnight",
  };
}

function nextShownCount(prev: TodayActionCache | null | undefined, cache: TodayActionCache): number {
  if (!prev?.data?.action) return 1;
  const prevTitle = prev.data.action.toLowerCase().slice(0, 60);
  const newTitle = (cache.data.action ?? "").toLowerCase().slice(0, 60);
  // Substantial similarity: share 3+ words or one is a substring of the other
  const prevWords = new Set(prevTitle.split(/\s+/).filter((w: string) => w.length > 4));
  const newWords = newTitle.split(/\s+/).filter((w: string) => w.length > 4);
  const overlap = newWords.filter((w: string) => prevWords.has(w)).length;
  if (overlap >= 3 || prevTitle.includes(newTitle.slice(0, 30)) || newTitle.includes(prevTitle.slice(0, 30))) return (prev.shown_count ?? 1) + 1;
  return 1;
}

export async function upsertTodayActionCache(
  admin: SupabaseAdminLike,
  userId: string,
  cache: TodayActionCache,
): Promise<void> {
  // Read existing cache to increment shown_count if the task is the same
  let shownCount = 1;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const existing = await (admin as any)
      .from("user_behavior_state")
      .select("value")
      .eq("user_id", userId)
      .eq("key", "today_action_cache")
      .maybeSingle();
    shownCount = nextShownCount(existing?.data?.value as TodayActionCache | null, cache);
  } catch { /* non-fatal — default shown_count=1 */ }

  const { error } = await admin
    .from("user_behavior_state")
    .upsert(
      {
        user_id: userId,
        key: "today_action_cache",
        value: { ...cache, shown_count: shownCount },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,key" },
    );

  if (error) {
    throw new Error(error.message ?? "Failed to persist today_action_cache");
  }
}

/**
 * Writes a briefing-generated action into Today's cache ONLY if nothing else wrote the cache since it was read.
 * Insert-if-absent when there is no row; otherwise an UPDATE that applies only while `updated_at` is still the value
 * just read. If anything else wrote in between (Today saving its own action, another project, another request) nothing
 * is written and the result is "conflict", so a slow briefing can never replace a newer action. Throws only on a real
 * database error. A row already holding an action for the same day is never replaced: this project's own is a "conflict", another project's is left alone ("other_project").
 * Used by the on-demand briefing; the night batch keeps `upsertTodayActionCache`.
 */
export async function commitBriefingActionCache(
  admin: SupabaseAdminLike,
  userId: string,
  cache: TodayActionCache,
): Promise<"written" | "conflict" | "other_project"> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = admin as any;
  const { data: row, error: readError } = await db.from("user_behavior_state").select("value, updated_at").eq("user_id", userId).eq("key", "today_action_cache").maybeSingle();
  if (readError) throw new Error(readError.message ?? "Failed to read today_action_cache");
  const stamp = (observed?: string | null) => {
    const now = new Date();
    return observed && now.getTime() <= Date.parse(observed) ? new Date(Date.parse(observed) + 1).toISOString() : now.toISOString();
  };
  if (!row) {
    const { error } = await db.from("user_behavior_state").insert({ user_id: userId, key: "today_action_cache", value: { ...cache, shown_count: 1 }, updated_at: stamp() });
    if (!error) return "written";
    if (error.code === "23505" || /duplicate key|unique constraint/i.test(error.message ?? "")) return "conflict";
    throw new Error(error.message ?? "Failed to persist today_action_cache");
  }
  const held = row.value as TodayActionCache | null;
  if (held?.data?.action && held.date === cache.date) {
    // The caller found no action for this project and day before generating. A row holding one now was written since:
    // for this project it is a newer action (conflict); for another project it is theirs to keep.
    return held.projectId === cache.projectId ? "conflict" : "other_project";
  }
  const observed = (row.updated_at as string | null) ?? null;
  let q = db.from("user_behavior_state").update({ value: { ...cache, shown_count: nextShownCount(row.value as TodayActionCache | null, cache) }, updated_at: stamp(observed) }).eq("user_id", userId).eq("key", "today_action_cache");
  q = observed === null ? q.is("updated_at", null) : q.eq("updated_at", observed);
  const { data: hit, error } = await q.select("user_id");
  if (error) throw new Error(error.message ?? "Failed to persist today_action_cache");
  return Array.isArray(hit) && hit.length > 0 ? "written" : "conflict";
}

/**
 * Writes Today's cache only if it is still exactly what the caller read: `observed` is the row's updated_at (null = row exists
 * without one) or `undefined` when no row existed. Returns false when anything wrote in between, so the caller can look again
 * and ask the founder again rather than replace something they have not seen. Returns the new `updated_at` (the revision this write created) or null. Used where a founder explicitly replaces the
 * current task (Discovery's approved check).
 */
export async function writeTodayActionCacheIfUnchanged(
  admin: SupabaseAdminLike,
  userId: string,
  cache: TodayActionCache,
  observed: string | null | undefined,
): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = admin as any;
  const now = Date.now();
  const stamp = typeof observed === "string" && now <= Date.parse(observed) ? new Date(Date.parse(observed) + 1).toISOString() : new Date(now).toISOString();
  const value = { ...cache, shown_count: 1 };
  if (observed === undefined) {
    const { error } = await db.from("user_behavior_state").insert({ user_id: userId, key: "today_action_cache", value, updated_at: stamp });
    if (!error) return stamp;
    if (error.code === "23505" || /duplicate key|unique constraint/i.test(error.message ?? "")) return null;
    throw new Error(error.message ?? "Failed to persist today_action_cache");
  }
  let q = db.from("user_behavior_state").update({ value, updated_at: stamp }).eq("user_id", userId).eq("key", "today_action_cache");
  q = observed === null ? q.is("updated_at", null) : q.eq("updated_at", observed);
  const { data: hit, error } = await q.select("user_id");
  if (error) throw new Error(error.message ?? "Failed to persist today_action_cache");
  return Array.isArray(hit) && hit.length > 0 ? stamp : null;
}

/**
 * Undoes a write made by `writeTodayActionCacheIfUnchanged`, but only while that write is still the current revision
 * (`expectedStamp`). `previous` is the row as it was before (null = there was none). If anything else wrote since, the
 * founder's newer state is left alone and "changed" is returned. Throws only on a real database error.
 */
export async function restoreTodayActionCache(
  admin: SupabaseAdminLike,
  userId: string,
  expectedStamp: string,
  previous: { value: unknown; updated_at: string | null } | null,
): Promise<"restored" | "changed"> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = admin as any;
  const base = (m: any) => m.eq("user_id", userId).eq("key", "today_action_cache").eq("updated_at", expectedStamp); // eslint-disable-line @typescript-eslint/no-explicit-any
  const q = previous
    ? base(db.from("user_behavior_state").update({ value: previous.value, updated_at: new Date(Math.max(Date.now(), Date.parse(expectedStamp) + 1)).toISOString() }))
    : base(db.from("user_behavior_state").delete());
  const { data: hit, error } = await q.select("user_id");
  if (error) throw new Error(error.message ?? "Failed to restore today_action_cache");
  return Array.isArray(hit) && hit.length > 0 ? "restored" : "changed";
}
