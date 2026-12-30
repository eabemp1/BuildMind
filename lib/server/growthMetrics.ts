import { createAdminClient } from "@/lib/supabase/admin";

type Row = Record<string, unknown>;
type KnownCount = number | null;
const DAY = 86400000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
export const GROWTH_METRICS_UNAVAILABLE = "Growth metrics unavailable: source data could not be read completely.";

export type GrowthMetricStatus = "on_track" | "watch" | "below_target" | "no_data";

export interface GrowthMetric {
  key: string;
  label: string;
  value: number | null;
  target: number;
  unit: "percent" | "count";
  status: GrowthMetricStatus;
  detail: string;
}

export interface GrowthMetricsPayload {
  generatedAt: string;
  summary: GrowthMetric[];
  weeklyActive: { founders: number; since: string };
  /** Legacy fields are retained but intentionally unknown: the historical
   * cross-source activation and payment definitions were not provable. */
  conversion: { activatedUsers: KnownCount; paidActivatedUsers: KnownCount };
  acquisition: {
    dayStart: string;
    weekStart: string;
    registeredAccountsToday: number;
    genuineNewUsersToday: KnownCount;
    firstVerifiedLivePayersThisWeek: KnownCount;
    builderSubscriptionAccounts: number;
  };
  executionBehavior: {
    totalTasks: number;
    completedTasks: number;
    completedReflexionActions: number;
    partialReflexionActions: number;
    resolvedReflexionActions: number;
    foundersWithThreeCompletedActions: KnownCount;
    averageCompletedActionsPerActivatedFounder: number | null;
  };
  cohorts: {
    d30: { cohortSize: number; retained: number; windowStart: string; windowEnd: string };
  };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function date(value: unknown): Date | null {
  const raw = text(value);
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function percent(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : null;
}

function incomplete(): never {
  // No row data, backend error text or personal information crosses the API.
  throw new Error(GROWTH_METRICS_UNAVAILABLE);
}

function appendUnique(out: Row[], seen: Set<string>, batch: Row[]) {
  for (const row of batch) {
    const id = text(row.id);
    if (!id || seen.has(id)) incomplete();
    seen.add(id);
    out.push(row);
  }
}

/** Count and page explicitly. A restricted server page size, error, changing
 * count, duplicate or intentional scan bound must never become a false zero. */
async function rows(table: string, select: string): Promise<Row[]> {
  const admin = createAdminClient();
  const out: Row[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data, error, count } = await admin.from(table)
      .select(select, { count: "exact" })
      .order("id", { ascending: true })
      .range(out.length, out.length + PAGE_SIZE - 1);
    if (error || !Array.isArray(data) || count == null || !Number.isSafeInteger(count) || count < 0) incomplete();
    if (total !== null && count !== total) incomplete();
    total = count;
    if (total > PAGE_SIZE * MAX_PAGES) incomplete();
    appendUnique(out, seen, data as unknown as Row[]);
    if (out.length === total) return out;
    if (data.length === 0 || out.length > total) incomplete();
  }
  return incomplete();
}

/** Auth listUsers may omit pagination headers for a single page. Continue
 * through an explicit terminal empty page when no usable total is provided.
 * Never trust a short page alone or the SDK's default zero total. */
async function authUsers(): Promise<Row[]> {
  const admin = createAdminClient();
  const out: Row[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  for (let page = 1; page <= MAX_PAGES + 1; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PAGE_SIZE });
    if (error || !Array.isArray(data.users)) incomplete();
    const reported = data.total;
    if (typeof reported === "number" && reported > 0) {
      if (!Number.isSafeInteger(reported) || reported > PAGE_SIZE * MAX_PAGES || (total !== null && total !== reported)) incomplete();
      total = reported;
    }
    const batch = data.users as unknown as Row[];
    // Only use the account identity and creation timestamp; no metadata flags.
    appendUnique(out, seen, batch.map(row => {
      if (!date(row.created_at)) incomplete();
      return { id: row.id, created_at: row.created_at };
    }));
    if (out.length > PAGE_SIZE * MAX_PAGES || (total !== null && out.length > total)) incomplete();
    if (total !== null && out.length === total) return out;
    if (batch.length === 0) {
      if (total !== null && out.length !== total) incomplete();
      return out;
    }
  }
  return incomplete();
}

function record(map: Map<string, Date[]>, userId: string | null, rawDate: unknown, knownUsers: Set<string>, now: Date) {
  if (!userId || !knownUsers.has(userId)) return;
  const d = date(rawDate);
  if (!d || d > now) return;
  const existing = map.get(userId) ?? [];
  existing.push(d);
  map.set(userId, existing);
}

/** Ghana currently uses UTC; explicitly derive the calendar day in
 * Africa/Accra and Monday week boundary rather than a rolling 24h/7d window. */
function growthWindows(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const value = (kind: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === kind)!.value;
  const day = new Date(`${value("year")}-${value("month")}-${value("day")}T00:00:00.000Z`);
  const week = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
  return { day, week };
}

export async function getGrowthMetrics(now = new Date()): Promise<GrowthMetricsPayload> {
  const [users, contexts, projects, milestones, tasks, reflections, learning, subscriptions] = await Promise.all([
    authUsers(),
    rows("founder_context", "id,user_id,last_active"),
    rows("projects", "id,user_id,created_at"),
    rows("milestones", "id,project_id"),
    rows("tasks", "id,milestone_id,is_completed,created_at,updated_at"),
    rows("reflections", "id,user_id,outcome,created_at"),
    rows("reflexion_learning_log", "id,user_id,outcome,outcome_recorded_at"),
    rows("subscriptions", "id,user_id,plan"),
  ]);

  const knownUsers = new Set(users.map(user => text(user.id)!));
  const projectUser = new Map<string, string>();
  for (const project of projects) {
    const id = text(project.id);
    const userId = text(project.user_id);
    if (id && userId) projectUser.set(id, userId);
  }
  const milestoneUser = new Map<string, string>();
  for (const milestone of milestones) {
    const userId = projectUser.get(text(milestone.project_id) ?? "");
    if (userId) milestoneUser.set(text(milestone.id)!, userId);
  }

  // Recorded activity is only a proxy. Avoid autogenerated context updates
  // and unacted-on AI generations; neither is proof a person used the app.
  const activity = new Map<string, Date[]>();
  for (const project of projects) record(activity, text(project.user_id), project.created_at, knownUsers, now);
  for (const ctx of contexts) record(activity, text(ctx.user_id), ctx.last_active, knownUsers, now);
  for (const reflection of reflections) record(activity, text(reflection.user_id), reflection.created_at, knownUsers, now);
  for (const row of learning) {
    if (["completed", "partial", "overridden"].includes(text(row.outcome) ?? "")) {
      record(activity, text(row.user_id), row.outcome_recorded_at, knownUsers, now);
    }
  }
  for (const task of tasks) {
    if (task.is_completed === true) {
      record(activity, milestoneUser.get(text(task.milestone_id) ?? "") ?? null, task.updated_at ?? task.created_at, knownUsers, now);
    }
  }
  const weeklySince = new Date(now.getTime() - 7 * DAY);
  const weeklyActive = [...activity.values()].filter(dates => dates.some(d => d >= weeklySince)).length;

  // Only fully matured D30-37 windows enter the denominator.
  const d30Start = new Date(now.getTime() - 60 * DAY);
  const d30End = new Date(now.getTime() - 37 * DAY);
  const d30Cohort = users.filter(user => {
    const created = date(user.created_at);
    return created && created >= d30Start && created <= d30End;
  });
  const d30Retained = d30Cohort.filter(user => {
    const created = date(user.created_at)!;
    const day30 = new Date(created.getTime() + 30 * DAY);
    const day37 = new Date(created.getTime() + 37 * DAY);
    return (activity.get(text(user.id)!) ?? []).some(d => d >= day30 && d <= day37);
  }).length;

  // These are independent source-row indicators, not a count of unique
  // completed founder actions. No reliable identity spans legacy reflection,
  // roadmap and learning rows. Never sum them or promote partial/learned.
  const totalTasks = tasks.length;
  const completedTasks = tasks.filter(task => task.is_completed === true).length;
  const resolvedReflexion = learning.filter(row =>
    ["completed", "partial", "overridden", "ignored"].includes(text(row.outcome) ?? "")
  ).length;
  const completedReflexion = learning.filter(row => text(row.outcome) === "completed").length;
  const partialReflexion = learning.filter(row => text(row.outcome) === "partial").length;

  // Subscription records indicate a canonical plan marker, not payment proof
  // or even effective entitlement (which also depends on period and trial).
  const builderSubscriptionAccounts = new Set(subscriptions.filter(row =>
    row.plan === "builder" && knownUsers.has(text(row.user_id) ?? "")
  ).map(row => text(row.user_id))).size;
  const { day, week } = growthWindows(now);
  const registeredAccountsToday = users.filter(user => {
    const created = date(user.created_at);
    return created && created >= day && created <= now;
  }).length;

  const d30 = percent(d30Retained, d30Cohort.length);
  const taskCompletion = percent(completedTasks, totalTasks);
  return {
    generatedAt: now.toISOString(),
    summary: [
      {
        key: "d30_retention", label: "D30 recorded activity proxy", value: d30, target: 25, unit: "percent", status: "no_data",
        detail: `${d30Retained}/${d30Cohort.length} accounts had recorded activity 30–37 days after creation (fully aged cohorts only; not verified retention).`,
      },
      {
        key: "weekly_active_founders", label: "7-day recorded activity proxy", value: weeklyActive, target: 100, unit: "count", status: "no_data",
        detail: `Unique auth accounts with recorded activity since ${weeklySince.toISOString().slice(0, 10)}; activity records are not proof of human usage.`,
      },
      {
        key: "activated_to_paid", label: "Activated-to-paid conversion", value: null, target: 10, unit: "percent", status: "no_data",
        detail: "Unavailable: no stable cross-source action identity and no verified first-live-payment ledger. Builder plan records and webhook claims do not prove payment.",
      },
      {
        key: "execution_behavior", label: "Roadmap task completion (row status)", value: taskCompletion, target: 55, unit: "percent", status: "no_data",
        detail: `${completedTasks}/${totalTasks} roadmap task rows marked completed. Does not prove unique real actions, and is not combined with reflection or learning rows.`,
      },
      {
        key: "genuine_new_users_today", label: "Genuine new users today", value: null, target: 2, unit: "count", status: "no_data",
        detail: "Unavailable: auth account creation alone cannot exclude owner, test, duplicate or non-human accounts.",
      },
      {
        key: "first_live_payers_this_week", label: "First verified live payers this week", value: null, target: 2, unit: "count", status: "no_data",
        detail: "Unavailable: requires successful live provider charges, matched users and complete historical payment evidence (Monday–now, Ghana time).",
      },
    ],
    weeklyActive: { founders: weeklyActive, since: weeklySince.toISOString() },
    conversion: { activatedUsers: null, paidActivatedUsers: null },
    acquisition: {
      dayStart: day.toISOString(), weekStart: week.toISOString(), registeredAccountsToday,
      genuineNewUsersToday: null, firstVerifiedLivePayersThisWeek: null, builderSubscriptionAccounts,
    },
    executionBehavior: {
      totalTasks, completedTasks, completedReflexionActions: completedReflexion, partialReflexionActions: partialReflexion,
      resolvedReflexionActions: resolvedReflexion, foundersWithThreeCompletedActions: null,
      averageCompletedActionsPerActivatedFounder: null,
    },
    cohorts: {
      d30: { cohortSize: d30Cohort.length, retained: d30Retained, windowStart: d30Start.toISOString(), windowEnd: d30End.toISOString() },
    },
  };
}
