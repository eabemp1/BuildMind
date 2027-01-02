"use client";

import LimitsCard from "@/components/settings/LimitsCard";
import { FormEvent, Suspense, useEffect, useState, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { ensureUserProfile } from "@/lib/buildmind";
import { FEATURES } from "@/lib/features";
import { PLAN_NAMES, setStoredPlan, fetchAndSyncStoredPlanFromBillingStatus } from "@/lib/plan";

import BillingChangeNotice from "@/components/settings/BillingChangeNotice";
import { parseBillingChangeResponse } from "@/lib/billing/changeResponse";
import { formatAccessDate } from "@/lib/billing/cancellation";
import { usePlan } from "@/lib/usePlan";
import { TrialDetails } from "@/components/TrialDetails";
import { storage } from "@/lib/storage";
import { clearFounderInsight } from "@/lib/founderMemory";
import { DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_PREFS_KEY, parseNotificationPrefs, type NotificationPrefs } from "@/lib/notificationPrefs";
import { EVIDENCE_CUE_PREF } from "@/lib/evidenceCue";
import PushNotificationToggle from "@/components/PushNotificationToggle";
import AvatarUpload from "@/components/AvatarUpload";
import { ProfileCompletenessBar } from "@/components/ProfileCompletenessBar";
import { User, CreditCard, Bell, Bot, Shield, Check, Zap, Globe, Plug2, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Price } from "@/components/Price";
import ConnectedApps from "@/components/integrations/ConnectedApps";
import { isTrialOnly, trialLine } from "@/lib/billingView";

type Tab = "profile" | "account" | "notifications" | "ai" | "billing" | "integrations" | "public";

const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: "profile",        label: "Profile",        icon: User       },
  { id: "account",        label: "Account",        icon: Shield     },
  ...(FEATURES.notifications ? [{ id: "notifications" as Tab, label: "Notifications", icon: Bell }] : []),
  { id: "billing",        label: "Billing",        icon: CreditCard },
  { id: "integrations",   label: "Integrations",   icon: Plug2      },
  { id: "ai",             label: "AI Preferences",       icon: Bot        },
  { id: "public",         label: "Public Profile", icon: Globe      },
];

type ExportFormat = "json" | "report" | "csv";
interface ExportPreview { categories: Array<{ table: string; label: string; group: string; third_party: boolean; ai_generated: boolean }>; excluded: Array<{ table: string; reason: string }> }
const GROUP_LABEL: Record<string, string> = { profile: "Profile and settings", work: "Projects, milestones and tasks", history: "Reflections and activity", intelligence: "AI-generated analysis", growth: "Outreach, links and opportunities", account: "Account and usage" };
const CSV_CHOICES: Array<[string, string]> = [["tasks", "Tasks"], ["milestones", "Milestones"], ["reflections", "Reflections"], ["projects", "Projects"], ["score_history", "Score history"], ["activity_log", "Activity log"], ["radar_items", "Radar items"]];

function DataControls() {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [format, setFormat] = useState<ExportFormat>("json");
  const [csvTable, setCsvTable] = useState("tasks");
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [showList, setShowList] = useState(false);
  const [dl, setDl] = useState<{ ok: boolean; text: string } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const btn: React.CSSProperties = { border: "none", background: "var(--bm-bg3)", color: "var(--bm-text2)", borderRadius: 10, padding: "10px 16px", fontSize: 14, cursor: "pointer", minHeight: 42, fontFamily: "inherit" };
  const small: React.CSSProperties = { fontSize: 13.5, color: "var(--bm-text3)", lineHeight: 1.6, margin: 0 };

  async function loadPreview() {
    if (preview) return;
    try { const r = await fetch("/api/user/export?format=manifest", { cache: "no-store" }); const j = await r.json(); if (j?.ok) setPreview(j); } catch { /* the list is optional */ }
  }
  async function download() {
    setDownloading(true); setDl(null);
    try {
      const q = new URLSearchParams({ format, ...(format === "csv" ? { table: csvTable } : {}) });
      const res = await fetch(`/api/user/export?${q}`, { cache: "no-store" });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setDl({ ok: false, text: res.status === 401 ? "Please sign in again, then retry." : j.error ?? "The download failed. Try again in a moment." });
        return;
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `buildmind-data.${format === "report" ? "html" : format}`;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      const complete = res.headers.get("X-Export-Complete") === "true";
      const omitted = (res.headers.get("X-Export-Omitted-Columns") ?? "").split(",").filter(Boolean);
      const rows = res.headers.get("X-Export-Rows");
      setDl({
        ok: true,
        text: `Downloaded ${name} on ${new Date().toLocaleDateString()}${rows ? `, ${Number(rows).toLocaleString()} rows` : ""}. ${complete ? "Everything in your account was included." : "Some categories failed or were cut short. Open the file and read its manifest before relying on it."}${omitted.length ? ` Nested columns left out of the CSV: ${omitted.join(", ")}. Use the complete data download for those.` : ""}`,
      });
    } catch { setDl({ ok: false, text: "Could not reach the server. Check your connection and try again." }); }
    finally { setDownloading(false); }
  }
  async function requestDelete() {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/user/delete-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: typed }) });
      const j = await res.json().catch(() => ({}));
      setMsg(j.message ?? j.error ?? "Something went wrong. Email hello@buildmind.live.");
      if (res.ok) { setConfirming(false); setTyped(""); }
    } catch { setMsg("Could not reach the server. Try again."); }
    setBusy(false);
  }
  const grouped = preview ? Object.entries(GROUP_LABEL).map(([g, label]) => [label, preview.categories.filter((c) => c.group === g)] as const).filter(([, items]) => items.length) : [];
  const choice = (id: ExportFormat, title: string, text: string) => (
    <button type="button" role="radio" aria-checked={format === id} onClick={() => setFormat(id)}
      style={{ ...btn, textAlign: "left", display: "grid", gap: 4, padding: 16, background: format === id ? "var(--bm-accent-dim)" : "var(--bm-bg3)", boxShadow: format === id ? "inset 3px 0 0 var(--bm-accent)" : "none" }}>
      <span style={{ fontSize: 14, fontWeight: 700, color: "var(--bm-text)" }}>{title}</span>
      <span style={{ fontSize: 13, color: "var(--bm-text3)", lineHeight: 1.5 }}>{text}</span>
    </button>
  );
  return (
    <div style={{ marginTop: 36, display: "grid", gap: 20 }}>
      <div>
        <div style={{ fontSize: 16, fontWeight: 700, color: "var(--bm-text)", marginBottom: 6 }}>Your data</div>
        <p style={small}>Download what BuildMind holds about you. The file is made when you press the button, sent straight to you and not kept on our servers. Connected-app keys, device push keys and private links are never included.</p>
      </div>
      <div role="radiogroup" aria-label="Download format" style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))" }}>
        {choice("json", "Complete data (JSON)", "Everything, with a manifest listing every category and anything missing. Best for backups and moving to another tool.")}
        {choice("report", "Readable report", "A summary you can read or print to PDF. Your own records and AI interpretations are kept apart and labelled.")}
        {choice("csv", "One table (CSV)", "A spreadsheet of a single flat table. Nested details are left out and named after download.")}
      </div>
      {format === "csv" && (
        <div>
          <label htmlFor="csv-table" style={{ display: "block", fontSize: 14, fontWeight: 600, color: "var(--bm-text)", marginBottom: 8 }}>Which table?</label>
          <select id="csv-table" value={csvTable} onChange={(e) => setCsvTable(e.target.value)} style={{ ...btn, minWidth: 220 }}>
            {CSV_CHOICES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
      )}
      <div>
        <button type="button" style={{ ...btn, background: "var(--bm-accent)", color: "#151109", fontWeight: 700, opacity: downloading ? 0.6 : 1 }} disabled={downloading} onClick={download}>
          {downloading ? "Preparing your file..." : "Download"}
        </button>
        {dl && <p role="status" style={{ ...small, marginTop: 12, color: dl.ok ? "var(--bm-text2)" : "var(--bm-red)" }}>{dl.text}</p>}
      </div>
      <div>
        <button type="button" style={{ ...btn, background: "transparent", padding: "0", minHeight: 32, color: "var(--bm-accent)" }} onClick={() => { setShowList(!showList); void loadPreview(); }}>
          {showList ? "Hide what is included" : "See what is included"}
        </button>
        {showList && (
          <div style={{ marginTop: 12, display: "grid", gap: 16 }}>
            {!preview && <p style={small}>Loading...</p>}
            {grouped.map(([label, items]) => (
              <div key={label}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--bm-text)", marginBottom: 6 }}>{label}</div>
                <ul style={{ margin: 0, paddingLeft: 18, ...small }}>
                  {items.map((c) => <li key={c.table}>{c.label}{c.ai_generated ? " (AI-written interpretation)" : ""}{c.third_party ? " (includes emails typed by other people)" : ""}</li>)}
                </ul>
              </div>
            ))}
            {preview && (
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--bm-text)", marginBottom: 6 }}>Left out on purpose</div>
                <ul style={{ margin: 0, paddingLeft: 18, ...small }}>{preview.excluded.map((e) => <li key={e.table}>{e.reason}</li>)}</ul>
              </div>
            )}
            <p style={small}>AI-written items are model interpretations of your data. They can be wrong and are not facts about you.</p>
          </div>
        )}
      </div>
      <div style={{ paddingTop: 8 }}>
        {!confirming && <button type="button" style={{ ...btn, background: "transparent", padding: 0, minHeight: 32 }} onClick={() => { setConfirming(true); setMsg(null); }}>Delete my account</button>}
        {confirming && (
          <div style={{ display: "grid", gap: 10, maxWidth: 380 }}>
            <p style={small}>This removes your account and all data within 7 business days. Type DELETE to confirm.</p>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="DELETE" aria-label="Type DELETE to confirm" style={{ background: "var(--bm-bg3)", border: "none", borderRadius: 10, padding: "12px 14px", color: "var(--bm-text)", fontSize: 15 }} />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" style={{ ...btn, opacity: typed === "DELETE" && !busy ? 1 : 0.5 }} disabled={typed !== "DELETE" || busy} onClick={requestDelete}>{busy ? "Sending..." : "Request deletion"}</button>
              <button type="button" style={btn} onClick={() => { setConfirming(false); setTyped(""); }}>Cancel</button>
            </div>
          </div>
        )}
        {msg && <p role="status" style={{ ...small, marginTop: 10, color: "var(--bm-text2)" }}>{msg}</p>}
      </div>
    </div>
  );
}

function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className="bm-readable-control" style={{ display: "inline-flex", alignItems: "center", justifyContent: "flex-end", gap: 8, padding: "4px", border: 0, background: "transparent", color: "var(--bm-text2)", cursor: disabled ? "not-allowed" : "pointer", flexShrink: 0 }}>
      <span style={{ fontSize: "var(--text-xs)", fontWeight: 600 }}>{checked ? "On" : "Off"}</span>
      <span aria-hidden style={{ width: 42, height: 24, borderRadius: 12, position: "relative", flexShrink: 0,
        background: checked ? "var(--bm-accent)" : "var(--bm-bg4)", border: `1px solid ${checked ? "var(--bm-accent-bd)" : "var(--bm-border2)"}` }}>
        <motion.span animate={{ x: checked ? 20 : 2 }} transition={{ type: "spring", stiffness: 400, damping: 25 }}
          style={{ width: 18, height: 18, borderRadius: "50%", background: checked ? "var(--bm-on-accent)" : "var(--bm-text3)", position: "absolute", top: 2, left: 0 }} />
      </span>
    </button>
  );
}

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isMobile;
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <label style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--bm-text3)", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8 }}>
      {children}
    </label>
  );
}

function SettingsInput({ value, onChange, placeholder, type = "text", disabled }: {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
}) {
  const isMobile = useIsMobile();
  return (
    <input value={value} onChange={onChange} placeholder={placeholder} type={type} disabled={disabled}
      style={{ width: "100%", background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: 10, padding: isMobile ? "13px 14px" : "10px 14px", fontSize: isMobile ? 16 : 13, color: "var(--bm-text)", outline: "none", fontFamily: "inherit", boxSizing: "border-box", transition: "border-color 0.15s", opacity: disabled ? 0.5 : 1 }}
      onFocus={e => { e.target.style.borderColor = "var(--bm-accent-bd)"; }}
      onBlur={e => { e.target.style.borderColor = "var(--bm-border2)"; }} />
  );
}

function SaveButton({ loading, onClick, disabled = false }: { loading: boolean; onClick: () => void; disabled?: boolean }) {
  const isMobile = useIsMobile();
  return (
    <motion.button whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.97 }} onClick={onClick} disabled={loading || disabled}
      style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: isMobile ? "13px 20px" : "10px 20px", borderRadius: 10, border: "none", background: "var(--grad-primary)", color: "var(--bm-on-accent)", fontWeight: 600, fontSize: isMobile ? 14 : 13, cursor: loading || disabled ? "not-allowed" : "pointer", fontFamily: "inherit", opacity: loading || disabled ? 0.7 : 1, transition: "opacity 0.15s", width: isMobile ? "100%" : "auto" }}>
      {loading ? "Saving…" : <><Check size={14} /> Save changes</>}
    </motion.button>
  );
}

// ── Feature comparison data ───────────────────────────────────────────────────
const PLAN_FEATURES = [
  { label: "Daily AI action",              free: true,  builder: true  },
  { label: "Learns from your outcomes", free: false, builder: true },
  { label: "Behavioral memory",            free: false, builder: true  },
  { label: "Notion & Linear task sync",    free: false, builder: true  },
  { label: "Coach: up to 80 messages a day",  free: false, builder: true  },
  { label: "Weekly performance reports",   free: false, builder: true  },
  { label: "Break My Startup analysis",    free: true,  builder: true  },
  { label: "Morning briefings",            free: false, builder: true  },
];

// ── Integrations Tab ───────────────────────────────────────────────────────────
function IntegrationsTab({ initialStatus }: { initialStatus: string | null }) {
  const isMobile = useIsMobile();
  const [notionStatus, setNotionStatus] = useState<"idle" | "connected" | "error">("idle");
  const [linearStatus, setLinearStatus] = useState<"idle" | "connected" | "error">("idle");
  const [toast, setToast]               = useState<string | null>(null);
  const [loading, setLoading]           = useState(true);

  // Check current connection status from DB on load
  useEffect(() => {
    fetch("/api/integrations/status")
      .then(r => r.ok ? r.json() : null)
      .then((d: { notion?: boolean; linear?: boolean; needsReconnect?: { notion?: boolean; linear?: boolean } } | null) => {
        if (!d) return;
        // A saved token that stopped working reads as an error with a Connect link, not a false "Active".
        if (d.notion) setNotionStatus(d.needsReconnect?.notion ? "error" : "connected");
        if (d.linear) setLinearStatus(d.needsReconnect?.linear ? "error" : "connected");
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // Handle OAuth callback query params: ?integration=notion&status=connected
  useEffect(() => {
    if (!initialStatus) return;
    const params = new URLSearchParams(window.location.search);
    const integration = params.get("integration");
    const status      = params.get("status");
    if (!integration || !status) return;

    if (integration === "notion") {
      setNotionStatus(status === "connected" ? "connected" : "error");
      setToast(status === "connected" ? "Notion connected! Your tasks will now feed into your daily AI brief." : "Notion connection failed — try again.");
    } else if (integration === "linear") {
      setLinearStatus(status === "connected" ? "connected" : "error");
      setToast(status === "connected" ? "Linear connected! Your assigned issues will now feed into your daily AI brief." : "Linear connection failed — try again.");
    }

    // Clean the URL so refresh doesn't re-trigger
    const clean = window.location.pathname;
    window.history.replaceState({}, "", `${clean}?tab=integrations`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialStatus]);

  // Auto-clear toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const integrations = [
    {
      id: "notion",
      name: "Notion",
      desc: "Pulls incomplete tasks from your Notion database and feeds them into your daily AI brief. Prevents the AI from suggesting work you're already doing.",
      status: notionStatus,
      connectUrl: "/api/integrations/notion/connect",
      logo: "N",
      logoColor: "#000",
      logoBg: "#f5f5f4",
    },
    {
      id: "linear",
      name: "Linear",
      desc: "Syncs your assigned Linear issues into your daily brief. The AI knows what's already in your sprint before it suggests today's action.",
      status: linearStatus,
      connectUrl: "/api/integrations/linear/connect",
      logo: "L",
      logoColor: "#5e6ad2",
      logoBg: "#ededf6",
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            style={{
              padding: "10px 14px", borderRadius: 10,
              background: "var(--bm-green-dim)", border: "1px solid var(--bm-green-bd)",
              fontSize: 13, color: "var(--bm-green)", fontWeight: 500,
              display: "flex", alignItems: "center", gap: 8,
            }}
          >
            <Check size={14} /> {toast}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header explanation */}
      <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
        <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 6 }}>
          Task integrations
        </div>
        <div style={{ fontSize: isMobile ? 13 : 12, color: "var(--bm-text3)", lineHeight: 1.6, marginBottom: 0 }}>
          Connect your task manager so BuildMind knows what you&apos;re already working on.
          Your real tasks feed directly into the AI brief — no more generic suggestions.
        </div>
      </div>

      {/* Integration cards */}
      {integrations.map(intg => (
        <div
          key={intg.id}
          style={{
            background: "var(--bm-bg2)",
            border: `1px solid ${intg.status === "connected" ? "var(--bm-green-bd)" : "var(--bm-border)"}`,
            borderRadius: 16,
            padding: isMobile ? "18px" : "20px 22px",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", gap: 14, flexDirection: isMobile ? "column" : "row" }}>
            {/* Logo */}
            <div style={{
              width: 40, height: 40, borderRadius: 10, flexShrink: 0,
              background: intg.logoBg, border: "1px solid var(--bm-border)",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 16, fontWeight: 800, color: intg.logoColor,
            }}>
              {intg.logo}
            </div>

            {/* Info */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: "var(--bm-text)" }}>{intg.name}</span>
                {intg.status === "connected" && (
                  <span style={{
                    fontSize: 10, padding: "2px 8px", borderRadius: 20,
                    background: "var(--bm-green-dim)", color: "var(--bm-green)",
                    border: "1px solid var(--bm-green-bd)", fontWeight: 700, letterSpacing: "0.06em",
                  }}>
                    CONNECTED
                  </span>
                )}
                {intg.status === "error" && (
                  <span style={{
                    fontSize: 10, padding: "2px 8px", borderRadius: 20,
                    background: "rgba(224,85,85,0.08)", color: "var(--bm-red)",
                    border: "1px solid rgba(224,85,85,0.2)", fontWeight: 700,
                  }}>
                    RECONNECT NEEDED
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: "var(--bm-text3)", lineHeight: 1.6 }}>{intg.desc}</div>
            </div>

            {/* CTA */}
            <div style={{ flexShrink: 0, width: isMobile ? "100%" : "auto" }}>
              {intg.status === "connected" ? (
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--bm-green)" }}>
                  <Check size={14} /> Active
                </div>
              ) : (
                <a
                  href={intg.connectUrl}
                  style={{
                    display: "block", padding: "9px 18px", borderRadius: 10,
                    border: "1px solid var(--bm-border)",
                    background: "var(--bm-bg3)",
                    color: "var(--bm-text2)", fontSize: 12, fontWeight: 600,
                    textDecoration: "none", textAlign: "center",
                    width: isMobile ? "100%" : "auto",
                    boxSizing: "border-box",
                  }}
                >
                  Connect {intg.name}
                </a>
              )}
            </div>
          </div>
        </div>
      ))}

      {loading && (
        <div style={{ fontSize: 12, color: "var(--bm-text4)", textAlign: "center", padding: "8px 0" }}>
          Checking connection status…
        </div>
      )}

      {/* Read-only apps. They replace the old "Phase 2" placeholders: they work now and are optional. */}
      <div style={{ marginTop: 8 }}>
        <p style={{ fontFamily: "'DM Mono', monospace", fontSize: 9, textTransform: "uppercase", letterSpacing: "0.10em", color: "var(--bm-text3)", marginBottom: 12 }}>
          Optional, read-only: sharper drafts
        </p>
        <ConnectedApps />
      </div>
    </div>
  );
}

type CancelStep = "idle" | "confirm" | "reason" | "final";
const CANCEL_REASONS = [
  "Too expensive right now",
  "Not using it enough",
  "Missing a feature I need",
  "Switching to something else",
  "Just taking a break",
  "Other",
];

function BillingTab() {
  const isMobile = useIsMobile();
  const { plan } = usePlan();
  const [facts, setFacts] = useState<{ trialActive: boolean; trialEndsAt: string | null; billingStatus: string | null }>({ trialActive: false, trialEndsAt: null, billingStatus: null });
  const trialOnly = isTrialOnly({ plan, ...facts });
  // A trial is not a paid plan: no renewal wording, no cancel button, and the upgrade link stays visible.
  const isPaid = plan !== "free" && !trialOnly;
  const [loading, setLoading] = useState(true);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelStep, setCancelStep] = useState<CancelStep>("idle");
  const [cancelReason, setCancelReason] = useState("");
  const [manualMoney,setManualMoney]=useState<{until:string|null}|null>(null);
  const [scheduled, setScheduled] = useState<{ until: string | null } | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [projectionPending, setProjectionPending] = useState(false);

  async function loadBillingStatus() {
    try {
      const res = await fetch("/api/billing/status", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      setFacts({ trialActive: Boolean(data?.trial?.active), trialEndsAt: typeof data?.trial?.endsAt === "string" ? data.trial.endsAt : null, billingStatus: typeof data?.billingStatus === "string" ? data.billingStatus : null });
      setManualMoney(data?.billingProvider==="paystack_momo"?{until:typeof data?.currentPeriodEnd==="string"?data.currentPeriodEnd:null}:null);
      if (data?.cancelAtPeriodEnd) {
        setScheduled({ until: typeof data.currentPeriodEnd === "string" ? data.currentPeriodEnd : null });
      } else {
        setScheduled(null);
      }
    } catch {
      /* non-fatal */
    }
  }

  useEffect(() => {
    Promise.all([fetchAndSyncStoredPlanFromBillingStatus(), loadBillingStatus()]).finally(() => setLoading(false));
  }, []);

  const untilLabel = scheduled?.until ? formatAccessDate(scheduled.until) : null;

  async function resumeSubscription() {
    if (cancelLoading || projectionPending) return;
    setCancelLoading(true);
    setCancelError(null);
    try {
      const res = await fetch("/api/billing/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "resume" }),
      });
      const body = await res.json().catch(() => ({}));
      const result = parseBillingChangeResponse(res.status, body);
      if (!result.ok) throw new Error(result.message);
      setProjectionPending(result.pending);
      setDoneMessage(result.message);
      setCancelStep("idle");
      await Promise.allSettled([fetchAndSyncStoredPlanFromBillingStatus(),loadBillingStatus()]);
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : "Couldn't keep your subscription. Try again.");
    } finally {
      setCancelLoading(false);
    }
  }

  async function confirmCancel() {
    if (cancelLoading || projectionPending) return;
    setCancelLoading(true);
    setCancelError(null);
    try {
      const res = await fetch("/api/billing/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "cancel", reason: cancelReason || undefined }),
      });
      const body = await res.json().catch(() => ({}));
      const result = parseBillingChangeResponse(res.status, body);
      if (!result.ok) throw new Error(result.message);
      setProjectionPending(result.pending);
      setDoneMessage(result.message);
      setCancelStep("final");
      await Promise.allSettled([fetchAndSyncStoredPlanFromBillingStatus(),loadBillingStatus()]);
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : "Cancellation failed");
    } finally {
      setCancelLoading(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ background: isPaid ? "var(--bm-accent-dim)" : "var(--bm-bg2)", border: `1px solid ${isPaid ? "var(--bm-accent-bd)" : "var(--bm-border)"}`, borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexDirection: isMobile ? "column" : "row", gap: 16 }}>
          <div>
            <div style={{ fontSize: 10, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 700, marginBottom: 8 }}>Current Plan</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: "var(--bm-text)", letterSpacing: "-0.02em", marginBottom: 4 }}>{trialOnly ? `${PLAN_NAMES[plan] ?? plan} trial` : (PLAN_NAMES[plan] ?? plan)}</div>
            {trialOnly && <div style={{ fontSize: 12, color: "var(--bm-text3)" }}>{trialLine(facts.trialEndsAt)}</div>}
            {isPaid && (
              <div style={{ fontSize: 12, color: "var(--bm-text3)" }}>
                {manualMoney ? `Mobile Money · Builder access until ${manualMoney.until?formatAccessDate(manualMoney.until):"the end of the verified paid period"}. No automatic debit.` : projectionPending ? "Billing update pending · recorded access unchanged" : scheduled ? `Cancellation recorded · Builder continues until ${untilLabel ?? "the end of your paid period"}` : <><Price /> · Recorded as renewing monthly</>}
              </div>
            )}
          </div>
          {isPaid ? (
            <span style={{ fontSize: 10, padding: "4px 12px", borderRadius: 20, background: "var(--bm-accent-dim)", color: "var(--bm-accent)", border: "1px solid var(--bm-accent-bd)", fontWeight: 700, letterSpacing: "0.06em" }}>{projectionPending ? "PENDING" : scheduled ? "ENDING" : "ACTIVE"}</span>
          ) : (
            <a href="/upgrade" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: "12px 18px", borderRadius: 11, border: "none", background: "var(--grad-primary)", color: "var(--bm-on-accent, #09090A)", fontWeight: 700, fontSize: 13, textDecoration: "none", width: isMobile ? "100%" : "auto" }}>
              <Zap size={13} /> Upgrade to Builder
            </a>
          )}
        </div>
      </div>

      {trialOnly && <TrialDetails endsLabel={facts.trialEndsAt && !Number.isNaN(new Date(facts.trialEndsAt).getTime()) ? new Date(facts.trialEndsAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }) : null} />}

      {!trialOnly && <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: "var(--bm-text2)", marginBottom: 4 }}>{manualMoney?"Manage one-time access":"Manage subscription"}</div>
        <div style={{ fontSize: 12, color: "var(--bm-text3)", marginBottom: 16 }}>{manualMoney?"Mobile Money never renews automatically. When your verified month ends, renew manually from Upgrade.":"Cancel any time. You keep Builder until the end of the period you paid for."}</div>
        {doneMessage && cancelStep === "idle" && (
          <BillingChangeNotice message={doneMessage} pending={projectionPending} />
        )}
        {!manualMoney && !projectionPending && scheduled && cancelStep !== "final" && (
          <div>
            <div style={{ fontSize: 13, color: "var(--bm-text2)", lineHeight: 1.6, marginBottom: 12 }}>
              BuildMind records renewal as stopped, and Builder access continues{untilLabel ? ` until ${untilLabel}` : " until your paid period ends"}.
            </div>
            <button onClick={resumeSubscription} disabled={cancelLoading}
              style={{ padding: "10px 18px", borderRadius: 10, border: "none", background: "var(--bm-accent)", color: "#0a0a0a", fontSize: 12, fontWeight: 700, cursor: cancelLoading ? "not-allowed" : "pointer", fontFamily: "inherit", opacity: cancelLoading ? 0.7 : 1 }}>
              {cancelLoading ? "Restarting..." : "Keep my subscription"}
            </button>
            {cancelError && <div style={{ fontSize: 11, color: "var(--bm-red)", marginTop: 10 }}>{cancelError}</div>}
          </div>
        )}
        {!manualMoney && !projectionPending && !scheduled && cancelStep === "idle" && isPaid && (
          <button onClick={() => { setDoneMessage(null); setCancelStep("confirm"); }}
            style={{ padding: "9px 18px", borderRadius: 10, border: "1px solid rgba(224,85,85,0.25)", background: "rgba(224,85,85,0.06)", color: "var(--bm-red)", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
            Cancel subscription
          </button>
        )}
        {cancelStep === "confirm" && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: "var(--bm-text)", marginBottom: 8 }}>Before you go…</div>
            <p style={{ fontSize: 13, color: "var(--bm-text3)", marginBottom: 16, lineHeight: 1.6 }}>Cancelling stops future charges. You keep Builder until the end of the period you've already paid for, and you can change your mind before then.</p>
            <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", gap: 8 }}>
              <button onClick={() => setCancelStep("reason")} style={{ padding: "10px 18px", borderRadius: 10, border: "none", background: "var(--bm-red)", color: "#fff", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>Continue</button>
              <button onClick={() => setCancelStep("idle")} style={{ padding: "10px 18px", borderRadius: 10, border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text2)", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Keep Builder</button>
            </div>
          </motion.div>
        )}
        {cancelStep === "reason" && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--bm-text2)", marginBottom: 12 }}>What's the main reason? <span style={{ fontWeight: 400, color: "var(--bm-text3)" }}>(optional)</span></div>
            <div style={{ display: "flex", flexDirection: "column", gap: 7, marginBottom: 16 }}>
              {CANCEL_REASONS.map(r => (
                <button key={r} onClick={() => setCancelReason(r)}
                  style={{ padding: "10px 14px", borderRadius: 10, border: `1px solid ${cancelReason === r ? "var(--bm-accent-bd)" : "var(--bm-border)"}`, background: cancelReason === r ? "var(--bm-accent-dim)" : "transparent", color: cancelReason === r ? "var(--bm-accent)" : "var(--bm-text2)", fontSize: 12, cursor: "pointer", fontFamily: "inherit", textAlign: "left" }}>
                  {r}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", gap: 8 }}>
              <button onClick={confirmCancel} disabled={cancelLoading}
                style={{ padding: "10px 18px", borderRadius: 10, border: "none", background: "var(--bm-red)", color: "#fff", fontSize: 12, fontWeight: 700, cursor: cancelLoading ? "not-allowed" : "pointer", fontFamily: "inherit", opacity: cancelLoading ? 0.7 : 1 }}>
                {cancelLoading ? "Cancelling..." : "Confirm cancel"}
              </button>
              <button onClick={() => setCancelStep("idle")} style={{ padding: "10px 18px", borderRadius: 10, border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text2)", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>Go back</button>
            </div>
            {cancelError && <div style={{ fontSize: 11, color: "var(--bm-red)", marginTop: 10 }}>{cancelError}</div>}
          </motion.div>
        )}
        {cancelStep === "final" && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <BillingChangeNotice message={doneMessage} pending={projectionPending} />
          </motion.div>
        )}
      </div>}

      {loading && <div style={{ fontSize: 12, color: "var(--bm-text4)", textAlign: "center" }}>Loading billing status…</div>}
    </div>
  );
}

function SettingsContent() {
  const isMobile = useIsMobile();
  const { plan } = usePlan();
  const searchParams = useSearchParams();
  // If redirected from OAuth callback, default to integrations tab
  const initialIntegrationStatus = searchParams.get("integration");
  const [tab, setTab] = useState<Tab>(() => {
    const asked = searchParams.get("tab");
    const known = TABS.find((t) => t.id === asked);
    if (known) return known.id;
    if (initialIntegrationStatus) return "integrations";
    return "profile";
  });
  const activeTab = useRef(tab);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarUploadError, setAvatarUploadError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [notifs, setNotifs] = useState<NotificationPrefs>(DEFAULT_NOTIFICATION_PREFS);
  const [evidenceCueOptIn, setEvidenceCueOptIn] = useState(false);
  const [notifState, setNotifState] = useState<"loading" | "ready" | "error" | "saving" | "saved" | "saveFailed">("loading");
  const [notifRetry, setNotifRetry] = useState(0);
  const notifBusy = useRef(false);
  // Only a successful server read establishes the default or saved switches.
  useEffect(() => {
    if (!FEATURES.notifications) return;
    let alive = true;
    setNotifState("loading");
    fetch(`/api/user/behavior-state?keys=${encodeURIComponent(NOTIFICATION_PREFS_KEY+","+EVIDENCE_CUE_PREF)}`, { cache: "no-store" })
      .then(async r => { const body = await r.json(); if (!r.ok || body?.ok !== true) throw new Error("Preferences unavailable"); return body.values; })
      .then(values => { if (alive) { setNotifs(parseNotificationPrefs(values?.[NOTIFICATION_PREFS_KEY])); setEvidenceCueOptIn(values?.[EVIDENCE_CUE_PREF]===true); setNotifState("ready"); } })
      .catch(() => { if (alive) setNotifState("error"); });
    return () => { alive = false; };
  }, [notifRetry]);
  // Serialize preference writes; only display a changed switch after confirmation.
  const updateNotif = async (key: keyof NotificationPrefs, value: boolean) => {
    if (notifState === "loading" || notifState === "error" || notifBusy.current) return;
    notifBusy.current = true; setNotifState("saving");
    const next = { ...notifs, [key]: value };
    try {
      const r = await fetch("/api/user/behavior-state", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values: { [NOTIFICATION_PREFS_KEY]: next } }) });
      const body = await r.json();
      if (!r.ok || body?.ok !== true) throw new Error("Save not confirmed");
      setNotifs(next); setNotifState("saved");
    } catch { setNotifState("saveFailed"); }
    finally { notifBusy.current = false; }
  };
  // Separate pref key: updating unrelated notification switches on a stale
  // device cannot re-enable this explicitly opted-in, in-app-only cue.
  const updateEvidenceCue = async (value:boolean) => {
    if (notifState === "loading" || notifState === "error" || notifBusy.current) return;
    notifBusy.current=true;setNotifState("saving");
    try {
      const response=await fetch("/api/user/behavior-state",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({values:{[EVIDENCE_CUE_PREF]:value}})});
      const body=await response.json();
      if(!response.ok||body?.ok!==true)throw Error("Save not confirmed");
      setEvidenceCueOptIn(value);setNotifState("saved");
    }catch{setNotifState("saveFailed");}finally{notifBusy.current=false;}
  };
  const [clearingMemory, setClearingMemory] = useState(false);
  const [memoryCleared, setMemoryCleared] = useState(false);
  const [aiPersonality, setAiPersonality] = useState<"direct" | "supportive" | "challenger">("direct");
  const [userId, setUserId] = useState<string>("");
  // Public profile state
  const [publicProfile, setPublicProfile] = useState(false);
  const [publicUsername, setPublicUsername] = useState("");
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [publicSaving, setPublicSaving] = useState(false);
  const [publicSaved, setPublicSaved] = useState(false);
  const [profileState, setProfileState] = useState<"loading" | "ready" | "error">("loading");
  const [personalityState, setPersonalityState] = useState<"loading" | "ready" | "error">("loading");
  const [profileError, setProfileError] = useState<string | null>(null);
  const [personalityError, setPersonalityError] = useState<string | null>(null);
  const [personalitySaving, setPersonalitySaving] = useState(false);
  const [personalitySaved, setPersonalitySaved] = useState(false);
  const [profileRetry, setProfileRetry] = useState(0);
  const retryTarget = useRef<"both" | "profile" | "personality">("both");
  const confirmedSlug = useRef("");
  const owner = useRef<string | null>(null);
  const authOwner = useRef<string | null | undefined>(undefined);
  const epoch = useRef(0);
  const profileBusy = useRef(false);
  const personalityBusy = useRef(false);

  // Hide the old draft immediately upon an account change; stale reads and
  // writes may never commit their UI results into a different owner's form.
  useEffect(() => {
    const sb = createClient();
    const { data: { subscription } } = sb.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null;
      if (authOwner.current === undefined) { authOwner.current = next; return; }
      if (authOwner.current === next) return;
      authOwner.current = next;
      ++epoch.current;
      owner.current = null;
      profileBusy.current = personalityBusy.current = false;
      setUserId(""); setEmail(""); setName(""); setUsername(""); setBio(""); setAvatarUrl("");
      setPublicUsername(""); setPublicProfile(false);
      setSaved(false); setPublicSaved(false); setPersonalitySaved(false);
      setSaving(false); setPublicSaving(false); setPersonalitySaving(false);
      setProfileError(null); setUsernameError(null); setPersonalityError(null);
      setProfileState("loading"); setPersonalityState("loading");
      retryTarget.current = "both";
      setProfileRetry(v => v + 1);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let active = true;
    const version = ++epoch.current;
    const target = retryTarget.current;
    retryTarget.current = "both";
    if (target === "both") owner.current = null;
    if (target !== "personality") { setProfileState("loading"); setProfileError(null); setUsernameError(null); }
    if (target !== "profile") { setPersonalityState("loading"); setPersonalityError(null); }
    const current = () => active && version === epoch.current;
    const load = async () => {
      const sb = createClient();
      let uid: string;
      try {
        const { data, error } = await sb.auth.getUser();
        if (!current()) return;
        if (error || !data.user) throw Error("Sign in again");
        uid = data.user.id;
        if (authOwner.current !== undefined && authOwner.current !== uid) throw Error("Account changed");
        authOwner.current = uid;
        owner.current = uid;
        storage.onSignIn(uid);
        setUserId(uid); setEmail(data.user.email ?? "");
        await ensureUserProfile({ id: uid, email: data.user.email ?? "" });
        if (!current()) return;
      } catch {
        if (current()) { setProfileState("error"); setPersonalityState("error"); }
        return;
      }

      // A successful null profile is a genuinely new account; an error is
      // not an empty profile and cannot unlock a destructive default save.
      const loadProfile = async () => {
        try {
          const { data: profile, error } = await sb.from("profiles")
            .select("name, username, bio, avatar_url, public_profile")
            .eq("id", uid).maybeSingle();
          if (!current()) return;
          if (error) throw error;
          setName(profile?.name ?? ""); setUsername(profile?.username ?? "");
          confirmedSlug.current = profile?.username ?? "";
          setPublicUsername(profile?.username ?? ""); setBio(profile?.bio ?? "");
          setAvatarUrl(profile?.avatar_url ?? ""); setPublicProfile(profile?.public_profile ?? false);
          setProfileState("ready");
        } catch { if (current()) setProfileState("error"); }
      };
      const loadPersonality = async () => {
        try {
          const res = await fetch("/api/user/behavior-state?keys=ai_personality&expectedOwner="+encodeURIComponent(uid), { cache:"no-store" });
          const body = await res.json();
          if (!res.ok || body?.ok !== true || body?.ownerVerified !== true) throw Error("Preference unavailable");
          if (!current()) return;
          const value = body.values?.ai_personality;
          const resolved = value === "direct" || value === "supportive" || value === "challenger" ? value : "direct";
          storage.set("bm_ai_personality", resolved);
          setAiPersonality(resolved); setPersonalityState("ready");
        } catch { if (current()) setPersonalityState("error"); }
      };
      await Promise.all([target !== "personality" ? loadProfile() : Promise.resolve(), target !== "profile" ? loadPersonality() : Promise.resolve()]);
    };
    void load();
    return () => { active = false; };
  }, [profileRetry]);

  const verifyOwner = async (uid: string, version: number) => {
    const sb = createClient();
    const { data, error } = await sb.auth.getUser();
    if (error || data.user?.id !== uid || owner.current !== uid || epoch.current !== version) throw Error("Account changed. Reload your settings.");
    return sb;
  };

  async function handleSave() {
    const uid = owner.current, version = epoch.current;
    if (activeTab.current !== "profile" || profileState !== "ready" || !uid || profileBusy.current) return;
    profileBusy.current = true;
    setSaving(true); setSaved(false); setProfileError(null);
    try {
      const sb = await verifyOwner(uid, version);
      const slug = username.trim().toLowerCase();
      const { data, error } = await sb.from("profiles").upsert({
        id: uid, name: name.trim(), username: slug, bio: bio.trim(),
        avatar_url: avatarUrl.trim() || null, updated_at: new Date().toISOString(),
      }).select("id").single();
      if (error || data?.id !== uid) throw Error("Profile save was not confirmed.");
      if (epoch.current !== version) return;
      const previous = confirmedSlug.current;
      confirmedSlug.current = slug;
      setPublicUsername(value => value === previous ? slug : value);
      setSaved(true);
    } catch { if (epoch.current === version) setProfileError("Could not save your profile. Your edits are still here; try again."); }
    finally { if (epoch.current === version) { profileBusy.current = false; setSaving(false); } }
  }

  async function handlePersonalitySave() {
    const uid = owner.current, version = epoch.current;
    if (activeTab.current !== "ai" || personalityState !== "ready" || !uid || personalityBusy.current) return;
    personalityBusy.current = true;
    setPersonalitySaving(true); setPersonalitySaved(false); setPersonalityError(null);
    try {
      await verifyOwner(uid, version);
      const res = await fetch("/api/user/behavior-state", { method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify({expectedOwner:uid,values:{ai_personality:aiPersonality}}) });
      const body = await res.json();
      if (!res.ok || body?.ok !== true) throw Error("Preference save was not confirmed");
      if (epoch.current !== version) return;
      storage.set("bm_ai_personality", aiPersonality); setPersonalitySaved(true);
    } catch { if (epoch.current === version) setPersonalityError("Could not save your preference. Your choice is still here; try again."); }
    finally { if (epoch.current === version) { personalityBusy.current = false; setPersonalitySaving(false); } }
  }

  async function handlePublicSave() {
    const uid = owner.current, version = epoch.current;
    if (activeTab.current !== "public" || profileState !== "ready" || !uid || profileBusy.current) return;
    setUsernameError(null); setPublicSaved(false);
    const slug = publicUsername.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!slug) { setUsernameError("Username is required to enable a public profile."); return; }
    if (slug.length < 3) { setUsernameError("Username must be at least 3 characters."); return; }
    profileBusy.current = true; setPublicSaving(true);
    try {
      const sb = await verifyOwner(uid, version);
      if (slug !== confirmedSlug.current) {
        const { data: existing, error } = await sb.from("profiles").select("id").eq("username", slug).neq("id", uid).maybeSingle();
        if (error) throw error;
        if (epoch.current !== version) return;
        if (existing) { setUsernameError("That username is taken. Try another."); return; }
      }
      if (epoch.current !== version || owner.current !== uid) return;
      const { data, error } = await sb.from("profiles").upsert({
        id: uid, username: slug, public_profile: publicProfile, updated_at: new Date().toISOString(),
      }).select("id").single();
      if (error || data?.id !== uid) throw Error("Public profile save was not confirmed");
      if (epoch.current !== version) return;
      const previous = confirmedSlug.current;
      confirmedSlug.current = slug;
      setUsername(value => value === previous ? slug : value); setPublicUsername(slug); setPublicSaved(true);
    } catch { if (epoch.current === version) setUsernameError("Could not save your public profile. Your edits are still here; try again."); }
    finally { if (epoch.current === version) { profileBusy.current = false; setPublicSaving(false); } }
  }

  function readStatus(state: "loading" | "ready" | "error", label: string) {
    return state === "ready" ? null : <div role="status" style={{fontSize:14,color:"var(--bm-text2)",lineHeight:1.5}}>
      {state === "loading" ? `Loading ${label}…` : <>Could not load {label}. No changes made. <button type="button" className="bm-readable-control" disabled={saving || publicSaving || personalitySaving} onClick={() => {retryTarget.current=profileState==="loading"||personalityState==="loading"?"both":label==="your AI preference"?"personality":"profile";setProfileRetry(v=>v+1);}} style={{background:"transparent",color:"var(--bm-text)",border:"1px solid var(--bm-border2)",borderRadius:8,padding:"8px 12px",marginTop:8}}>Retry</button></>}
    </div>;
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-0 py-1 sm:px-6 sm:py-7">
      <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
        <PageHeader
          title="Settings"
          subtitle="Manage your account, notifications, and AI preferences."
        />
      </motion.div>

      <div className="flex flex-col gap-5 lg:flex-row">
        {/* Sidebar nav */}
        <div className="w-full shrink-0 overflow-x-auto pb-1 lg:w-40 lg:overflow-visible">
          <nav className="flex min-w-max flex-row gap-2 lg:min-w-0 lg:flex-col">
            {TABS.map(t => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button key={t.id} onClick={() => { activeTab.current = t.id; setTab(t.id); }}
                  className={`flex h-9 shrink-0 cursor-pointer items-center gap-2.5 rounded-none border-b-2 px-3.5 text-left text-[13px] transition-colors lg:w-full lg:rounded-lg lg:border-b-0 lg:border-l-2 ${
                    active
                      ? "border-[var(--bm-accent)] bg-[var(--bm-accent-dim)] font-semibold text-[var(--bm-accent)]"
                      : "border-transparent bg-transparent font-normal text-[var(--bm-text3)] hover:bg-[var(--bm-bg3)] hover:text-[var(--bm-text2)]"
                  }`}>
                  <Icon size={14} strokeWidth={active ? 2.2 : 1.6} style={{ flexShrink: 0 }} />
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Content area */}
        <div className="min-w-0 flex-1">
          <AnimatePresence mode="wait">
            <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>

              {tab === "profile" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  {/* Profile completeness card (full card) */}
                  <ProfileCompletenessBar />
                  <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
                    <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 20 }}>Profile details</div>
                    {readStatus(profileState,"your profile")}
                    {profileState === "ready" && <fieldset disabled={saving || publicSaving} style={{border:0,padding:0,margin:0,minWidth:0,display: "flex", flexDirection: "column", gap: isMobile ? 18 : 16}}>
                      <div>
                        <FieldLabel>Profile Photo</FieldLabel>
                        <AvatarUpload key={userId} currentUrl={avatarUrl} onUpload={value=>{if(owner.current===userId){setAvatarUrl(value);setSaved(false);}}} />
                        {/* Or paste URL */}
                        <div style={{ fontSize: 10, color: "var(--bm-text4)", marginBottom: 6 }}>or paste an image URL</div>
                        <SettingsInput value={avatarUrl} onChange={(e) => {setAvatarUrl(e.target.value);setSaved(false);}} placeholder="https://..." />
                      </div>
                      <div><FieldLabel>Full Name</FieldLabel><SettingsInput value={name} onChange={(e) => {setName(e.target.value);setSaved(false);}} placeholder="Alex Johnson" /></div>
                      <div><FieldLabel>Username</FieldLabel><SettingsInput value={username} onChange={(e) => {setUsername(e.target.value);setSaved(false);}} placeholder="alexbuilds" /></div>
                      <div>
                        <FieldLabel>Bio</FieldLabel>
                        <textarea value={bio} onChange={e => {setBio(e.target.value);setSaved(false);}} rows={3} placeholder="Building in public. Founder of [startup]."
                          style={{ width: "100%", background: "var(--bm-bg3)", border: "1px solid var(--bm-border2)", borderRadius: 10, padding: isMobile ? "13px 14px" : "10px 14px", fontSize: isMobile ? 16 : 13, color: "var(--bm-text)", outline: "none", fontFamily: "inherit", resize: "none", boxSizing: "border-box", lineHeight: 1.55, transition: "border-color 0.15s" }}
                          onFocus={e => { e.target.style.borderColor = "var(--bm-accent-bd)"; }}
                          onBlur={e => { e.target.style.borderColor = "var(--bm-border2)"; }} />
                      </div>
                    </fieldset>}
                  </div>
                  {profileError && <p role="alert" style={{fontSize:14,color:"var(--bm-text2)"}}>{profileError}</p>}
                  <div style={{ display: "flex", justifyContent: "flex-end", alignItems: isMobile ? "stretch" : "center", flexDirection: isMobile ? "column" : "row", gap: 14 }}>
                    <AnimatePresence>
                      {saved && (
                        <motion.span initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                          style={{ fontSize: 12, color: "var(--bm-green)", display: "flex", alignItems: "center", gap: 6 }}>
                          <Check size={12} /> Saved
                        </motion.span>
                      )}
                    </AnimatePresence>
                    <SaveButton loading={saving} disabled={profileState!=="ready" || publicSaving} onClick={handleSave} />
                  </div>
                </div>
              )}

              {tab === "account" && (
                <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
                  <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 20 }}>Account</div>
                  <div><FieldLabel>Email Address</FieldLabel><SettingsInput value={email} onChange={() => {}} disabled placeholder="you@example.com" /></div>
                  <div style={{ fontSize: 11, color: "var(--bm-text3)", marginTop: 8 }}>Email is managed through your auth provider.</div>
                  <DataControls />
                </div>
              )}

              {tab === "notifications" && FEATURES.notifications && (
                <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
                  <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 20 }}>Notifications</div>
                  <p role="status" style={{ fontSize: "var(--text-sm)", color: "var(--bm-text3)", marginBottom: 8 }}>{notifState === "loading" ? "Loading preferences…" : notifState === "error" ? "Could not load preferences. No changes made." : notifState === "saving" ? "Saving preference…" : notifState === "saved" ? "Preference saved." : notifState === "saveFailed" ? "Save not confirmed. Reload preferences before trying again." : "Each change saves immediately."}</p>
                  {(notifState === "error" || notifState === "saveFailed") && <button type="button" className="bm-readable-control" onClick={() => setNotifRetry(v => v + 1)} style={{ padding: "8px 14px", color: "var(--bm-text2)", background: "transparent", border: "1px solid var(--bm-border2)", borderRadius: 8 }}>Reload preferences</button>}
                  {notifState !== "loading" && notifState !== "error" && <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
                    {[
                      { key: "streakReminder", label: "Streak Reminder", desc: "Daily reminder to complete your action" },
                      { key: "weeklyReport", label: "Weekly Report", desc: "Report-ready alert on Fridays and your Sunday recap email" },
                      { key: "coachTips", label: "Coach tips", desc: "Occasional startup insights from your coach" },
                    ].map(({ key, label, desc }) => (
                      <div key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: isMobile ? "18px 0" : "16px 0", borderBottom: "1px solid var(--bm-border)" }}>
                        <div>
                          <div style={{ fontSize: isMobile ? 14 : 13, fontWeight: 500, color: "var(--bm-text2)", marginBottom: 2 }}>{label}</div>
                          <div style={{ fontSize: isMobile ? 12 : 11, color: "var(--bm-text3)", lineHeight: 1.45 }}>{desc}</div>
                        </div>
                        <Toggle label={label} checked={notifs[key as keyof typeof notifs]} disabled={notifState === "saving" || notifState === "saveFailed"} onChange={v => void updateNotif(key as keyof NotificationPrefs, v)} />
                      </div>
                    ))}
                    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:14,padding:isMobile?"18px 0":"16px 0",borderBottom:"1px solid var(--bm-border)"}}>
                      <div>
                        <div style={{fontSize:isMobile?14:13,fontWeight:500,color:"var(--bm-text2)"}}>In-app evidence follow-ups</div>
                        <div style={{fontSize:isMobile?12:11,color:"var(--bm-text3)",lineHeight:1.45}}>A quiet next step after your completed daily check-in, based on a recent recorded interview. No email or push.</div>
                      </div>
                      <Toggle label="In-app evidence follow-ups" checked={evidenceCueOptIn} disabled={notifState==="saving"||notifState==="saveFailed"} onChange={v=>void updateEvidenceCue(v)}/>
                    </div>
                  </div>}
                  {userId ? <div style={{ marginTop: 20 }}><PushNotificationToggle userId={userId} /></div> : null}
                </div>
              )}

              {tab === "ai" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <LimitsCard isMobile={isMobile} />
                  <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
                    <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 6 }}>AI Coach Personality</div>
                    <div style={{ fontSize: isMobile ? 13 : 12, color: "var(--bm-text3)", marginBottom: 18 }}>Choose how your AI Coach communicates with you.</div>
                    {readStatus(personalityState,"your AI preference")}
                    {personalityState==="ready" && <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                      {([ 
                        { id: "direct" as const, label: "Direct & Honest", desc: "Straight talk. No sugarcoating. Highest clarity." },
                        { id: "supportive" as const, label: "Supportive", desc: "Encouraging tone with actionable feedback." },
                        { id: "challenger" as const, label: "Challenger", desc: "Pushes your thinking hard. High intensity." },
                      ] satisfies { id: "direct" | "supportive" | "challenger"; label: string; desc: string }[]).map(opt => (
                        <button key={opt.id} aria-pressed={aiPersonality === opt.id} disabled={personalitySaving} onClick={() => {setAiPersonality(opt.id);setPersonalitySaved(false);}}
                          style={{ padding: isMobile ? "15px" : "13px 16px", borderRadius: 12, border: `1px solid ${aiPersonality === opt.id ? "var(--bm-accent-bd)" : "var(--bm-border)"}`, background: aiPersonality === opt.id ? "var(--bm-accent-dim)" : "var(--bm-bg3)", cursor: "pointer", fontFamily: "inherit", textAlign: "left", transition: "all 0.15s" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <div>
                              <div style={{ fontSize: isMobile ? 14 : 13, fontWeight: aiPersonality === opt.id ? 700 : 500, color: aiPersonality === opt.id ? "var(--bm-accent)" : "var(--bm-text2)", marginBottom: 3 }}>{opt.label}</div>
                              <div style={{ fontSize: isMobile ? 12 : 11, color: "var(--bm-text3)", lineHeight: 1.45 }}>{opt.desc}</div>
                            </div>
                            {aiPersonality === opt.id && <Check size={14} color="var(--bm-accent)" />}
                          </div>
                        </button>
                      ))}
                    </div>}
                  </div>
                  {/* D4 FIX: Allow founders to clear stored AI insights (privacy + accuracy) */}
                  <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
                    <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 6 }}>AI Memory</div>
                    <div style={{ fontSize: isMobile ? 13 : 12, color: "var(--bm-text3)", lineHeight: 1.55, marginBottom: 16 }}>
                      BuildMind stores behavioural patterns — avoidance signals, strengths, and coaching insights — to personalise future AI outputs.
                      If the AI has developed an inaccurate model of you, clearing this resets it.
                    </div>
                    {memoryCleared ? (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--bm-green, #22c55e)", fontSize: 13 }}>
                        <Check size={14} /> AI memory cleared.
                      </div>
                    ) : (
                      <button
                        onClick={async () => {
                          if (!confirm("Clear all stored AI insights and behavioural patterns? This cannot be undone.")) return;
                          setClearingMemory(true);
                          try {
                            await clearFounderInsight();
                            setMemoryCleared(true);
                          } catch {
                            alert("Failed to clear memory — please try again.");
                          } finally {
                            setClearingMemory(false);
                          }
                        }}
                        disabled={clearingMemory}
                        style={{ padding: "9px 18px", borderRadius: 10, border: "1px solid var(--bm-red, #ef4444)", background: "transparent", color: "var(--bm-red, #ef4444)", fontSize: 13, fontWeight: 600, cursor: clearingMemory ? "not-allowed" : "pointer", opacity: clearingMemory ? 0.6 : 1, fontFamily: "inherit" }}
                      >
                        {clearingMemory ? "Clearing…" : "Clear AI Memory"}
                      </button>
                    )}
                  </div>

                  {personalityError && <p role="alert" style={{fontSize:14,color:"var(--bm-text2)"}}>{personalityError}</p>}
                  {personalitySaved && <p role="status" style={{fontSize:14,color:"var(--bm-green)"}}>Preference saved.</p>}
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <SaveButton loading={personalitySaving} disabled={personalityState!=="ready"} onClick={handlePersonalitySave} />
                  </div>
                </div>
              )}

              {tab === "billing" && <BillingTab />}

              {tab === "integrations" && (
                <IntegrationsTab initialStatus={initialIntegrationStatus} />
              )}

              {tab === "public" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: isMobile ? "18px" : "22px 24px" }}>
                    <div style={{ fontSize: isMobile ? 15 : 13, fontWeight: 700, color: "var(--bm-text)", marginBottom: 6 }}>Public Founder Score</div>
                    <div style={{ fontSize: isMobile ? 13 : 12, color: "var(--bm-text3)", lineHeight: 1.55, marginBottom: 20 }}>
                      Share your Momentum Score publicly at <code style={{ background: "var(--bm-bg3)", padding: "2px 6px", borderRadius: 4, fontSize: 11 }}>buildmind.live/founder/{profileState==="ready" ? publicUsername || "your-username" : "your-username"}</code>
                    </div>

                    {readStatus(profileState,"your public profile")}
                    {profileState==="ready" && <fieldset disabled={publicSaving || saving} style={{padding:0,border:0,margin:0,minWidth:0}}>
                    <div style={{ marginBottom: 16 }}>
                      <FieldLabel>Username</FieldLabel>
                      <SettingsInput
                        value={publicUsername}
                        onChange={e => { setPublicUsername(e.target.value); setUsernameError(null); setPublicSaved(false); }}
                        placeholder="alexbuilds"
                      />
                      {publicUsername && (
                        <div style={{ fontSize: 11, color: "var(--bm-text3)", marginTop: 6 }}>
                          Preview: <span style={{ color: "var(--bm-accent)" }}>buildmind.live/founder/{publicUsername.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "")}</span>
                        </div>
                      )}
                      {usernameError && <div role="alert" style={{ fontSize: 13, color: "var(--bm-red)", marginTop: 6 }}>{usernameError}</div>}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, padding: "16px 0", borderTop: "1px solid var(--bm-border)" }}>
                      <div>
                        <div style={{ fontSize: isMobile ? 14 : 13, fontWeight: 500, color: "var(--bm-text2)", marginBottom: 2 }}>Show my Momentum Score publicly</div>
                        <div style={{ fontSize: isMobile ? 12 : 11, color: "var(--bm-text3)", lineHeight: 1.45 }}>
                          {FEATURES.publicFounderScore
                            ? "Anyone with your link can see your score and stage."
                            : "Currently gated — activate via FEATURES.publicFounderScore when ready."}
                        </div>
                      </div>
                      <Toggle label="Show my Momentum Score publicly" checked={publicProfile} disabled={publicSaving || saving} onChange={value=>{setPublicProfile(value);setPublicSaved(false);}} />
                    </div>

                    </fieldset>}
                    {!FEATURES.publicFounderScore && (
                      <div style={{ marginTop: 12, padding: "10px 14px", background: "rgba(232,160,32,0.06)", border: "1px solid rgba(232,160,32,0.18)", borderRadius: 8, fontSize: 12, color: "var(--bm-amber)" }}>
                        🔒 Public profiles are currently in private beta. Your settings will go live when this feature activates.
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 14 }}>
                    <AnimatePresence>
                      {publicSaved && (
                        <motion.span initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                          style={{ fontSize: 12, color: "var(--bm-green)", display: "flex", alignItems: "center", gap: 6 }}>
                          <Check size={12} /> Saved
                        </motion.span>
                      )}
                    </AnimatePresence>
                    <SaveButton loading={publicSaving} disabled={profileState!=="ready" || saving} onClick={handlePublicSave} />
                  </div>
                </div>
              )}

            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsContent />
    </Suspense>
  );
  }

