/**
 * lib/dataExport.ts - the founder's own data, in one download, with a manifest that says exactly what is in it.
 *
 * Rules this module enforces:
 *  - Every query is scoped to the signed-in user's id (the caller passes the id from the verified session).
 *  - Nothing is dropped silently: each category is reported as exported, empty, unavailable or failed, with a safe
 *    reason, and anything deliberately left out (credentials, device keys) is listed with why.
 *  - Credential-looking fields are removed and the manifest names which fields were removed.
 *  - The file is built in memory and streamed to the user; nothing is stored on the server.
 * Schema notes for readers of the file: docs/data-export.md.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const EXPORT_SCHEMA_VERSION = "2.0";
export const PAGE_SIZE = 1000;
export const MAX_ROWS_PER_TABLE = 20_000;

export type ExportGroup = "profile" | "work" | "history" | "intelligence" | "growth" | "account";

export interface ExportCategory {
  table: string;
  /** Column that holds the owner's id. */
  ownerCol: string;
  group: ExportGroup;
  label: string;
  /** Newest-first ordering column, when the table has one. */
  orderBy?: string;
  /** Stable unique secondary ordering; required for owner-bound goal/review pagination. */
  orderTieBreak?: string;
  /** Explicit minimal projection for server-side connection records. */
  columns?: string;
  /** Require the parent project to have the same verified owner as the row. */
  projectOwner?: boolean;
  /** True when the rows contain other people's data (for example emails typed into a signup page). */
  thirdParty?: boolean;
  /** True when the content is model-generated interpretation rather than something the founder recorded. */
  aiGenerated?: boolean;
}

export const EXPORT_CATEGORIES: ReadonlyArray<ExportCategory> = [
  { table: "profiles", ownerCol: "id", group: "profile", label: "Account profile" },
  { table: "founder_context", ownerCol: "user_id", group: "profile", label: "Founder context and settings" },
  { table: "founder_memory", ownerCol: "user_id", group: "profile", label: "Founder memory", aiGenerated: true },
  { table: "user_behavior_state", ownerCol: "user_id", group: "profile", label: "Saved preferences and app state", orderBy: "updated_at" },
  { table: "projects", ownerCol: "user_id", group: "work", label: "Projects", orderBy: "created_at" },
  { table: "milestones", ownerCol: "user_id", group: "work", label: "Milestones", orderBy: "created_at" },
  { table: "tasks", ownerCol: "user_id", group: "work", label: "Tasks", orderBy: "created_at" },
  { table: "conversation_people", ownerCol: "user_id", group: "work", label: "Customer conversations (people and notes)", orderBy: "created_at", aiGenerated: false },
  { table: "offer_pages", ownerCol: "user_id", group: "work", label: "Offer pages (text, link and counts)", orderBy: "created_at" },
  { table: "project_goals", ownerCol: "user_id", group: "work", label: "Goals and targets", orderBy: "updated_at", orderTieBreak: "project_id", aiGenerated: false, projectOwner: true },
  { table: "monthly_reckonings", ownerCol: "user_id", group: "work", label: "Monthly goal review decisions", orderBy: "created_at", orderTieBreak: "id", projectOwner: true },
  { table: "project_stage_evidence", ownerCol: "user_id", group: "work", label: "Stage evidence (proof attached to stage moves)", orderBy: "created_at" },
  { table: "break_runs", ownerCol: "user_id", group: "work", label: "Break My Startup history (past stress tests)", orderBy: "created_at", aiGenerated: true },
  { table: "demand_runs", ownerCol: "user_id", group: "work", label: "Demand checks you ran", orderBy: "created_at" },
  { table: "job_costs", ownerCol: "user_id", group: "work", label: "Estimated model use per job", orderBy: "created_at" },
  { table: "customer_experiments", ownerCol: "user_id", group: "work", label: "Customer experiments", orderBy: "created_at" },
  { table: "experiment_events", ownerCol: "user_id", group: "work", label: "Experiment entries", orderBy: "created_at" },
  { table: "experiment_evidence", ownerCol: "user_id", group: "work", label: "Experiment evidence", orderBy: "created_at" },
  { table: "survey_observation_receipts", ownerCol: "user_id", group: "work", label: "Private survey observation receipts", orderBy: "created_at" },
  { table: "experiment_offers", ownerCol: "user_id", group: "work", label: "Experiment offers", orderBy: "created_at" },
  { table: "lead_runs", ownerCol: "user_id", group: "work", label: "Customer searches you ran", orderBy: "created_at" },
  { table: "lead_results", ownerCol: "user_id", group: "work", label: "Customers you found and what happened", orderBy: "created_at" },
  { table: "market_watch_snapshots", ownerCol: "user_id", group: "work", label: "Market Watch weekly scans", orderBy: "created_at" },
  { table: "market_watch_competitors", ownerCol: "user_id", group: "work", label: "Market Watch competitors you added", orderBy: "created_at" },
  { table: "work_items", ownerCol: "user_id", group: "work", label: "Work library (prepared drafts and documents)", orderBy: "created_at", aiGenerated: true },
  { table: "prepared_work", ownerCol: "user_id", group: "work", label: "Prepared work (drafts and kits)", orderBy: "created_at", aiGenerated: true },
  { table: "discovery_explorations", ownerCol: "user_id", group: "work", label: "Discovery explorations (your inputs, market routes, saved evidence and decisions)", orderBy: "created_at" },
  { table: "discovery_approvals", ownerCol: "user_id", group: "work", label: "Discovery approvals (which check you put on Today, for which project and day)", orderBy: "created_at" },
  { table: "discovery_signals", ownerCol: "user_id", group: "work", label: "Discovery questions you marked \"I'd use an answer to this\"", orderBy: "created_at" },
  { table: "reflections", ownerCol: "user_id", group: "history", label: "Reflections", orderBy: "created_at" },
  { table: "voice_reflection_pilot_attempts", ownerCol: "user_id", group: "history", label: "Voice transcription usage (date and duration only)", orderBy: "charged_day" },
  { table: "action_logs", ownerCol: "user_id", group: "history", label: "Action log", orderBy: "created_at" },
  { table: "activity_log", ownerCol: "user_id", group: "history", label: "Activity log", orderBy: "created_at" },
  { table: "recovery_skip_pilot_enrollments", ownerCol: "user_id", group: "history", label: "Optional recovery pilot consent, allocation and choices", orderBy: "consent_at" },
  { table: "recovery_skip_pilot_receipts", ownerCol: "user_id", group: "history", label: "Explicit recovery pilot skip receipts", orderBy: "created_at" },
  { table: "recovery_mission_receipts", ownerCol: "user_id", group: "history", label: "Recovery missions and founder-confirmed outcomes", orderBy: "created_at", thirdParty: true, aiGenerated: true },
  { table: "today_feedback", ownerCol: "user_id", group: "history", label: "Feedback on Today tasks", orderBy: "created_at" },
  { table: "today_swaps", ownerCol: "user_id", group: "history", label: "Task swaps", orderBy: "created_at" },
  { table: "today_loops", ownerCol: "user_id", group: "history", label: "Open loops", orderBy: "created_at" },
  { table: "task_overrides", ownerCol: "user_id", group: "history", label: "Task overrides", orderBy: "created_at" },
  { table: "evening_checks", ownerCol: "user_id", group: "history", label: "Evening check-ins", orderBy: "created_at" },
  { table: "morning_briefings", ownerCol: "user_id", group: "history", label: "Morning briefings", orderBy: "created_at", aiGenerated: true },
  { table: "score_history", ownerCol: "user_id", group: "history", label: "Score history", orderBy: "created_at" },
  { table: "user_achievements", ownerCol: "user_id", group: "history", label: "Achievements", orderBy: "created_at" },
  { table: "reflexion_learning_log", ownerCol: "user_id", group: "intelligence", label: "Recommendation and learning log", orderBy: "created_at", aiGenerated: true },
  { table: "reflexion_quality_log", ownerCol: "user_id", group: "intelligence", label: "Recommendation quality checks", orderBy: "created_at", aiGenerated: true },
  { table: "today_quality_events", ownerCol: "user_id", group: "intelligence", label: "Today quality events", orderBy: "created_at", aiGenerated: true },
  { table: "cofounder_reframe_log", ownerCol: "user_id", group: "intelligence", label: "Co-founder reframes", orderBy: "created_at", aiGenerated: true },
  { table: "agent_runs", ownerCol: "user_id", group: "intelligence", label: "Agent crew runs", orderBy: "started_at", aiGenerated: true },
  { table: "agent_findings", ownerCol: "user_id", group: "intelligence", label: "Agent crew findings", orderBy: "created_at", aiGenerated: true },
  { table: "project_analyses", ownerCol: "user_id", group: "intelligence", label: "Project analyses", orderBy: "created_at", aiGenerated: true },
  { table: "weekly_reports", ownerCol: "user_id", group: "intelligence", label: "Weekly reports", orderBy: "created_at", aiGenerated: true },
  { table: "companion_settings", ownerCol: "user_id", group: "intelligence", label: "Companion settings" },
  { table: "companion_events", ownerCol: "user_id", group: "intelligence", label: "Companion events", orderBy: "created_at" },
  { table: "radar_items", ownerCol: "user_id", group: "growth", label: "Radar opportunities and contacts", orderBy: "created_at" },
  { table: "radar_settings", ownerCol: "user_id", group: "growth", label: "Radar settings" },
  { table: "signal_links", ownerCol: "user_id", group: "growth", label: "Tracked links and pages", orderBy: "created_at" },
  { table: "landing_drafts", ownerCol: "user_id", group: "growth", label: "Saved landing page drafts", orderBy: "updated_at" },
  { table: "posthog_project_snapshots", ownerCol: "user_id", group: "growth", label: "PostHog traffic snapshots (aggregate counts and dates)", orderBy: "updated_at", thirdParty: true },
  { table: "signal_events", ownerCol: "user_id", group: "growth", label: "Visits, signups and confirmations on your links", orderBy: "created_at", thirdParty: true },
  { table: "dist_conversations", ownerCol: "user_id", group: "growth", label: "Distribution conversations", orderBy: "created_at" },
  { table: "dist_drafts", ownerCol: "user_id", group: "growth", label: "Distribution drafts", orderBy: "created_at", aiGenerated: true },
  { table: "dist_experiments", ownerCol: "user_id", group: "growth", label: "Distribution experiments", orderBy: "created_at" },
  { table: "ventures_blueprints", ownerCol: "user_id", group: "growth", label: "Venture blueprints", orderBy: "created_at", aiGenerated: true },
  { table: "venture_tracks", ownerCol: "user_id", group: "growth", label: "Venture tracks", orderBy: "created_at" },
  { table: "break_shares", ownerCol: "user_id", group: "growth", label: "Shared Break My Startup results", orderBy: "created_at" },
  { table: "testimonials", ownerCol: "user_id", group: "growth", label: "Testimonials you submitted", orderBy: "created_at" },
  // Only human-relevant connection metadata. The internal issuer subject binding
  // and account ID are not required (the export already identifies its owner).
  { table: "chatgpt_mcp_grants", ownerCol: "user_id", group: "account", label: "ChatGPT connection grants (issuer, client, grant/revocation dates)", orderBy: "granted_at", columns: "issuer,client_id,granted_at,revoked_at" },
  { table: "subscriptions", ownerCol: "user_id", group: "account", label: "Subscription status" },
  { table: "paystack_checkout_commitments", ownerCol: "user_id", group: "account", label: "Paystack checkout commitments", orderBy: "reserved_at" },
  { table: "paystack_momo_commitments", ownerCol: "user_id", group: "account", label: "Mobile Money checkout commitments (no hosted payment links)", orderBy: "reserved_at", columns: "reference,user_id,mode,email,catalog_plan_code,amount_minor,currency,offer,reserved_at,consumed_at,bound_at" },
  { table: "paystack_momo_receipts", ownerCol: "user_id", group: "account", label: "Mobile Money verified one-time payment receipts", orderBy: "paid_at" },
  { table: "paystack_momo_adjustments", ownerCol: "user_id", group: "account", label: "Mobile Money refunds and disputes", orderBy: "occurred_at" },
  { table: "paystack_paid_receipts", ownerCol: "user_id", group: "account", label: "Verified Paystack payment receipts", orderBy: "paid_at" },
  { table: "paystack_entitlement_bindings", ownerCol: "user_id", group: "account", label: "Paystack verified subscription history" },
  { table: "paystack_payment_adjustments", ownerCol: "user_id", group: "account", label: "Paystack refunds and disputes", orderBy: "occurred_at" },
  { table: "paystack_lifecycle_receipts", ownerCol: "user_id", group: "account", label: "Paystack subscription lifecycle events", orderBy: "occurred_at" },
  { table: "ai_usage", ownerCol: "user_id", group: "account", label: "AI usage counters" },
  { table: "ai_usage_daily", ownerCol: "user_id", group: "account", label: "Daily AI usage" },
  { table: "teams_waitlist", ownerCol: "user_id", group: "account", label: "Teams waitlist entry" },
];

/** Tables that hold a user id but are deliberately not exported, with the reason shown to the user. */
export const EXCLUDED_TABLES: ReadonlyArray<{ table: string; reason: string }> = [
  { table: "chatgpt_mcp_issuer_accounts", reason: "Internal pseudonymous issuer account binding; connection metadata is exported separately." },
  { table: "chatgpt_mcp_issuer_families", reason: "Internal OAuth grant-family state and revocation tombstones; account connection metadata is exported separately." },
  { table: "chatgpt_mcp_issuer_objects", reason: "Encrypted OAuth credential and interaction state; credentials and transient protocol records are not exported." },
  { table: "chatgpt_mcp_link_attempts", reason: "Temporary, single-use connection verification state; active grant and revocation metadata are exported separately." },
  { table: "integrations", reason: "Holds the access keys for apps you connected. Keys are never exported." },
  { table: "polar_entitlement_receipts", reason: "Internal delivery receipts prevent duplicate billing events. Your subscription status is exported separately." },
  { table: "polar_refund_receipts", reason: "Protected internal signed adjustment receipts prevent duplicate or out-of-order entitlement changes. Refund invoices and receipts are available in the Polar customer portal." },
  { table: "polar_checkout_commitments", reason: "Internal checkout reservations and provider checkout identifiers protect against repeat charges and are not exported. Your subscription status is exported separately." },
  { table: "paystack_payment_notice_outbox", reason: "Internal delivery deduplication for verified payment notices. Your actual payment receipts and refund history are exported separately." },
  { table: "push_subscriptions", reason: "Holds your browser or phone's push-notification keys. Not useful as data and sensitive." },
  { table: "radar_feeds", reason: "Holds the private link to your Radar calendar feed." },
  { table: "trial_claims", reason: "An anti-abuse record used to enforce one trial per person." },
  { table: "owner_events", reason: "Internal operator analytics about the product, not your content." },
  { table: "funnel_events", reason: "Product analytics events used to improve onboarding." },
  { table: "briefing_opens", reason: "Email-open tracking used to time notifications." },
  { table: "work_document_reservations", reason: "Internal temporary allowance receipts prevent concurrent saves from using the same document slot. Your saved Work documents are exported separately; internal receipt tokens are not exported." },
  { table: "today_checkin_receipts", reason: "Internal receipts prevent a retry from counting a check-in twice. Your progress and action history are exported separately." },
  { table: "scheduled_job_log", reason: "A system log of background jobs." },
];

/** Tables that exist in the live database but are not created by the migrations in this repository. */
export const LIVE_ONLY_TABLES = ["projects", "reflections", "agent_runs", "agent_findings", "action_logs", "prepared_work", "project_stage_evidence", "break_runs"] as const;

/** Field names removed from every row. Whole-name matches only, so "tokens_used" is kept. */
const SECRET_KEY = /^(?:.*_)?(?:access_?token|refresh_?token|id_?token|api_?key|secret|password|authorization|credentials?|share_?token|confirm_?token|token|private_?key)$/i;

/** Remove credential-looking keys at any depth, noting which names were removed. Pure. */
/** projects.momentum_score and execution_score are old mirrors (momentum defaults to 50); the screens use the live scorecard. */
function dropStaleScores<T>(rows: T): T {
  if (!Array.isArray(rows)) return rows;
  return rows.map((r) => {
    if (!r || typeof r !== "object") return r;
    const { momentum_score: _m, execution_score: _e, ...rest } = r as Record<string, unknown>;
    return rest;
  }) as unknown as T;
}

export function redactSecrets<T>(value: T, removed?: Set<string>): T {
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v, removed)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) { removed?.add(k); continue; }
      out[k] = redactSecrets(v, removed);
    }
    return out as T;
  }
  return value;
}

export type CategoryStatus = "exported" | "empty" | "unavailable" | "failed";

export interface CategoryManifest {
  table: string;
  label: string;
  group: ExportGroup;
  status: CategoryStatus;
  exported_rows: number;
  /** Rows the database reports for this user, when it said. */
  total_rows: number | null;
  truncated: boolean;
  /** Safe, plain-language reason for unavailable / failed / truncated. Never an internal error. */
  reason?: string;
  redacted_fields?: string[];
  contains_third_party_data?: boolean;
  ai_generated?: boolean;
}

export interface DataExport {
  schema_version: string;
  exported_at: string;
  user_id: string;
  email: string | null;
  /** True only when nothing failed and nothing was cut short. Categories with no table are listed, not hidden. */
  complete: boolean;
  summary: { categories: number; exported: number; empty: number; unavailable: number; failed: number; total_rows: number; truncated: number };
  manifest: CategoryManifest[];
  excluded: Array<{ table: string; reason: string }>;
  /** Backward compatible with version 1. */
  tables: Record<string, unknown[]>;
  skipped: string[];
  truncated: string[];
  notes: string[];
}

const MISSING = /42P01|PGRST205|does not exist|schema cache/i;

function classify(error: unknown): { status: "unavailable" | "failed"; reason: string } {
  const e = error as { code?: string; message?: string } | null;
  if (MISSING.test(`${e?.code ?? ""} ${e?.message ?? ""}`)) return { status: "unavailable", reason: "This kind of data is not set up in your account yet, so there is nothing to export." };
  return { status: "failed", reason: "This category could not be read just now. Download again in a few minutes." };
}

/** Reads every row for one owner, newest first, up to MAX_ROWS_PER_TABLE. */
async function readAll(admin: SupabaseClient, cat: ExportCategory, userId: string): Promise<{ rows: unknown[]; total: number | null; error: unknown | null }> {
  const rows: unknown[] = [];
  let total: number | null = null;
  let order = cat.orderBy;
  for (let from = 0; from < MAX_ROWS_PER_TABLE; from += PAGE_SIZE) {
    const run = (ord?: string) => {
      const columns = cat.projectOwner ? (cat.columns ?? "*") + ",project_owner:projects!inner(user_id)" : cat.columns ?? "*";
      let q = admin.from(cat.table).select(columns, { count: "exact" }).eq(cat.ownerCol, userId);
      if(cat.projectOwner)q=q.eq("project_owner.user_id",userId);
      if (ord) q = q.order(ord, { ascending: false });
      if(cat.orderTieBreak) q=q.order(cat.orderTieBreak,{ascending:true});
      return q.range(from, from + PAGE_SIZE - 1);
    };
    let res = await run(order);
    // Legacy categories may be missing an optional ordering column. For the
    // two scoped receipt tables never page unsorted, which can omit records.
    if (res.error && order && !cat.orderTieBreak) { order = undefined; res = await run(undefined); }
    if (res.error) return { rows, total, error: cat.orderTieBreak && res.error.code==="42703" ? {code:"STABLE_ORDER_UNVERIFIED"} : res.error };
    if (typeof res.count === "number") total = res.count;
    const page = (res.data ?? []) as unknown[];
    if(cat.projectOwner){
      // A legacy inconsistent row must not cross the parent boundary even if
      // the service query returns an unexpected embedded shape.
      for(const raw of page){
        const record=raw as Record<string,unknown>;
        const parent=record?.project_owner as Record<string,unknown>|undefined;
        if(record?.[cat.ownerCol]!==userId||!parent||parent.user_id!==userId)
          return {rows:[],total:null,error:{code:"PROJECT_OWNER_UNVERIFIED"}};
      }
      for(const raw of page){const {project_owner:_parent,...record}=raw as Record<string,unknown>;rows.push(record);}
    }else rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return { rows, total, error: null };
}

export async function buildDataExport(admin: SupabaseClient, user: { id: string; email?: string | null }, now = new Date()): Promise<DataExport> {
  const tables: Record<string, unknown[]> = {};
  const results = await Promise.all(EXPORT_CATEGORIES.map(async (cat): Promise<CategoryManifest> => {
    const base: CategoryManifest = { table: cat.table, label: cat.label, group: cat.group, status: "empty", exported_rows: 0, total_rows: null, truncated: false };
    if (cat.thirdParty) base.contains_third_party_data = true;
    if (cat.aiGenerated) base.ai_generated = true;
    try {
      const { rows, total, error } = await readAll(admin, cat, user.id);
      if (error) { const c = classify(error); return { ...base, status: c.status, reason: c.reason }; }
      const removed = new Set<string>();
      tables[cat.table] = redactSecrets(cat.table === "projects" ? dropStaleScores(rows) : rows, removed);
      const truncated = rows.length >= MAX_ROWS_PER_TABLE && (total === null || total > rows.length);
      return {
        ...base,
        status: rows.length ? "exported" : "empty",
        exported_rows: rows.length,
        total_rows: total,
        truncated,
        ...(truncated ? { reason: `Only the newest ${MAX_ROWS_PER_TABLE.toLocaleString("en-US")} rows are included. Email hello@buildmind.live for the rest.` } : {}),
        ...(removed.size ? { redacted_fields: [...removed].sort() } : {}),
      };
    } catch {
      const c = classify(null);
      return { ...base, status: c.status, reason: c.reason };
    }
  }));

  const count = (s: CategoryStatus) => results.filter((r) => r.status === s).length;
  const truncatedList = results.filter((r) => r.truncated).map((r) => r.table).sort();
  const skipped = results.filter((r) => r.status === "unavailable" || r.status === "failed").map((r) => r.table).sort();
  const summary = {
    categories: results.length, exported: count("exported"), empty: count("empty"), unavailable: count("unavailable"), failed: count("failed"),
    total_rows: results.reduce((n, r) => n + r.exported_rows, 0), truncated: truncatedList.length,
  };
  return {
    schema_version: EXPORT_SCHEMA_VERSION,
    exported_at: now.toISOString(),
    user_id: user.id,
    email: user.email ?? null,
    complete: summary.failed === 0 && summary.truncated === 0,
    summary,
    manifest: results,
    excluded: [...EXCLUDED_TABLES],
    tables,
    skipped,
    truncated: truncatedList,
    notes: [
      "Fields named in redacted_fields were removed because they act like passwords or private links.",
      "In founder_context, the tasks_completed_* and consecutive_tasks_completed counters count check-ins whose outcome was completed, partial or learned. Blocked, skipped and abandoned check-ins are not counted. Counters written before 13 November 2026 may still include blocked days.",
      "Project momentum and execution scores are not exported: the stored copies are old placeholders. The live scores are on your Overview and Progress screens.",
      "Categories marked ai_generated hold model-written interpretations. They are suggestions, not facts about you.",
      "signal_events can include email addresses typed by people who visited your pages. Handle them as that person's data.",
    ],
  };
}

/** What a download would contain, without reading any rows. For the screen shown before downloading. */
export function describeExport(): { categories: Array<Pick<ExportCategory, "table" | "label" | "group"> & { third_party: boolean; ai_generated: boolean }>; excluded: typeof EXCLUDED_TABLES } {
  return {
    categories: EXPORT_CATEGORIES.map((c) => ({ table: c.table, label: c.label, group: c.group, third_party: Boolean(c.thirdParty), ai_generated: Boolean(c.aiGenerated) })),
    excluded: EXCLUDED_TABLES,
  };
}

