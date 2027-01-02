"use client";
import "./reflection-layout.css";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { updateAchievementStats, checkAndUnlockAchievements, getAchievementStats } from "@/lib/achievements";
import { notifyStreakMilestone } from "@/lib/notifications";
import { trackFunnelStep } from "@/lib/onboarding-analytics";
import ResolveTest from "@/components/reflect/ResolveTest";
import { ChevronRight, Flame, Brain, ArrowRight, X, ImagePlus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { storage } from "@/lib/storage";
import { persistBehaviorState } from "@/lib/userBehaviorState";
import { broadcastTabEvent } from "@/lib/tabSync";
import TestimonialModal, {
  shouldShowTestimonialModal,
  markTestimonialAsked,
  type TestimonialSource,
} from "@/components/TestimonialModal";
import { PageHeader } from "@/components/ui/PageHeader";
import { sanitizeOutput } from "@/lib/sanitizeOutput";
import { ReflectionField } from "./components/ReflectionField";
import { ConfidenceSelector } from "./components/ConfidenceSelector";
import { OutcomePicker, type ReflectionOutcome } from "./components/OutcomePicker";
import { FollowUpPicker, type FollowUpValue } from "./components/FollowUpPicker";
import { SignalPicker, type SignalValue } from "./components/SignalPicker";
import { ReflectionCompletion, type FollowUpReceipt, type RecordedActivity } from "./components/ReflectionCompletion";
import { reflectionReceipt, type ReflectionReceipt } from "@/lib/reflectionReceipt";
import { effectiveStreak } from "@/lib/streak";
import { withinUndoWindow } from "@/lib/reflectionUndo";
import { ReflectionInputMode } from "@/components/reflection/VoiceNoteCapture";
import { applyVoiceDraft, REFLECTION_VOICE_DESTINATIONS } from "@/lib/voiceReflectionDraft";
import { transcribeReflectionVoice, type VoiceCheckinScope } from "@/lib/voiceReflectionClient";
import { ACTIVE_PROJECT_CHANGED_EVENT, getActiveProjectId } from "@/lib/api";

type Outcome = ReflectionOutcome;
type ReflectionHistoryEntry = {
  date: number;
  outcome: string;
  note: string;
  confidence: number;
  causality: string;
};

const OUTCOME_CHIPS: { id: Outcome; label: string; sublabel: string; color: string; bg: string; border: string; icon: string }[] = [
  { id: "completed", label: "Nailed it",         sublabel: "Made real progress",  color: "var(--bm-green)", bg: "var(--bm-accent-dim)",   border: "var(--bm-accent-bd)",         icon: "✓" },
  { id: "partial",   label: "Partly done",       sublabel: "Made some progress",  color: "var(--bm-amber)", bg: "rgba(232,160,32,0.08)",  border: "rgba(232,160,32,0.22)",       icon: "◐" },
  { id: "blocked",   label: "Got blocked",       sublabel: "Hit a roadblock",     color: "var(--bm-red)",   bg: "rgba(224,85,85,0.08)",   border: "rgba(224,85,85,0.22)",        icon: "✕" },
  { id: "learned",   label: "Learned something", sublabel: "New insight",         color: "#A78BFA",         bg: "rgba(167,139,250,0.08)", border: "rgba(167,139,250,0.22)",      icon: "↯" },
];

const CONFIDENCE_LABELS = ["", "Lost", "Uncertain", "Steady", "Confident", "Unstoppable"];
const CONFIDENCE_COLORS = ["", "var(--bm-red)", "var(--bm-amber)", "var(--bm-text2)", "var(--bm-teal)", "var(--bm-accent)"];

function newReflectKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `r-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Same day key the Today page stamps onto its check-in snapshot (local date).
function reflectDayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export default function ReflectPage() {
  // One key per form visit: a double tap or a retry after a slow response is the same reflection.
  const reflectKeyRef = useRef<string>(newReflectKey());
  // The local day is pinned when a save is first attempted and kept for its retries, so a retry after midnight is the SAME save.
  const attemptDayRef = useRef<string | null>(null);
  const router = useRouter();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // FIX: outcome used to be freely re-pickable here even when it arrived
  // pre-filled from Today's check-in — but by the time a founder reaches
  // this page, task-complete has already run the full momentum/streak/XP/
  // pattern-detection pipeline for whatever outcome they tapped on Today.
  // Letting them silently pick a different one here only changed the task's
  // stored status, leaving those stats permanently mismatched with no
  // reconciliation. Lock the choice instead — matches how the reward was
  // actually calculated.
  const [outcomeLocked, setOutcomeLocked] = useState(false);
  const [whatTried, setWhatTried] = useState("");
  const [whatHappened, setWhatHappened] = useState("");
  const [whatLearned, setWhatLearned] = useState("");
  const [blocker, setBlocker] = useState("");
  const [followUp, setFollowUp] = useState<FollowUpValue>({ choice: null, measure: "" });
  const [signal, setSignal] = useState<SignalValue>({ kind: null, count: 1 });
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [confidence, setConfidence] = useState(3);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  // Arrived on a day that already has a reflection: it can be redone only inside the undo window.
  const [lockedEarlier, setLockedEarlier] = useState(false);
  // Known from this device that today is reflected: wait for the server answer instead of showing the form first.
  const [checkingDone, setCheckingDone] = useState(true);
  const [undoMsg, setUndoMsg] = useState("");
  const [causality, setCausality] = useState("");
  const [witnessed, setWitnessed] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [userId, setUserId] = useState<string | null>(null);

  // The Co-founder can open this page with what you did already filled in (?tried=...).
  useEffect(() => {
    try {
      const t = new URLSearchParams(window.location.search).get("tried");
      if (t) setWhatTried((prev) => prev || t.slice(0, 300));
    } catch { /* ignore */ }
  }, []);

  const [todayAction, setTodayAction] = useState("");
  const [history, setHistory] = useState<ReflectionHistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [streak, setStreak] = useState(0);
  const [startupStage, setStartupStage] = useState("Idea");
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [testimonialSource, setTestimonialSource] = useState<TestimonialSource | null>(null);
  const [testimonialOpen, setTestimonialOpen] = useState(false);
  const [historySynthesis, setHistorySynthesis] = useState<string | null>(null);
  // A "blocked" reflection must say what blocked it: the blocker is what lets the
  // next Today task remove it, and it was empty in every real blocked reflection.
  // Claiming "Nailed it" must say what actually happened; that line (a number, a
  // reply, "nothing yet") is what the next task is built from.
  const canSubmit = outcome !== null && whatTried.trim().length > 0 && (outcome !== "blocked" || blocker.trim().length > 0) && (outcome !== "completed" || whatHappened.trim().length > 0);
  const [receipt, setReceipt] = useState<ReflectionReceipt | null>(null);
  const [receiptAssessment, setReceiptAssessment] = useState<string[]>([]);
  const [followUpReceipt, setFollowUpReceipt] = useState<FollowUpReceipt | null>(null);
  const [recordedActivity, setRecordedActivity] = useState<RecordedActivity | undefined>(undefined);
  const [confidenceAdjustment, setConfidenceAdjustment] = useState<{ before: number; after: number; trend: "up" | "down" | "flat" | "unknown" } | undefined>(undefined);

  useEffect(() => {
    // Pre-fill outcome from today page redirect
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const preOutcome = params.get("outcome") as Outcome | null;
      if (preOutcome && ["completed", "partial", "blocked", "learned"].includes(preOutcome)) {
        setOutcome(preOutcome);
        setOutcomeLocked(true);
      }
    }
    try {
      const saved = storage.getJSON("bm_reflect_history", []);
      setHistory(saved);
      setStreak(0); // Server is source of truth.
    } catch {}
    (async () => {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          setUserId(user.id);
          const [summariesRes, reflectionsRes, founderCtxRes] = await Promise.allSettled([
            // The project the task was for (passed from Today), not whichever was edited most recently.
            (() => {
              const q = supabase.from("project_summaries").select("id, startup_stage").eq("user_id", user.id);
              // No link parameter (a notification, the Reflect tab): the project the founder has open, not the last one edited.
              const pid = new URLSearchParams(window.location.search).get("project") ?? getActiveProjectId();
              return (pid && /^[0-9a-f-]{36}$/i.test(pid) ? q.eq("id", pid) : q).order("updated_at", { ascending: false }).limit(1);
            })(),
            supabase
              .from("reflections")
              .select("id, outcome, note, confidence, today_action, created_at")
              .eq("user_id", user.id)
              .order("created_at", { ascending: false })
              .limit(30),
            supabase
              .from("founder_context")
              .select("streak, last_checkin_date")
              .eq("user_id", user.id)
              .maybeSingle(),
          ]);

          // Streak: server is always the authority. Local streak can be
          // stale or 0 cross-device — don't Math.max it against server, just use server.
          // If server has no streak yet (new user), fall back to 0 honestly.
          let resolvedStreak = 0;
          if (founderCtxRes.status === "fulfilled" && founderCtxRes.value.data !== null) {
            // A stored count never expires by itself — pass it through the
            // shared lapse rule so a stopped streak reads 0 here too.
            resolvedStreak = effectiveStreak(
              founderCtxRes.value.data?.streak,
              founderCtxRes.value.data?.last_checkin_date,
            );
          }
          setStreak(resolvedStreak);

          if (summariesRes.status === "fulfilled" && summariesRes.value.data?.[0]?.startup_stage) {
            setStartupStage(summariesRes.value.data[0].startup_stage);
          }
          let restoredReceipt = false;
          if (summariesRes.status === "fulfilled" && summariesRes.value.data?.[0]?.id) {
            const pid = summariesRes.value.data[0].id as string;
            setActiveProjectId(pid);
            restoredReceipt = (await loadSavedReflection(pid)) === true;
          }

          setCheckingDone(false);
          if (reflectionsRes.status === "fulfilled" && reflectionsRes.value.data?.length) {
            const serverHistory = reflectionsRes.value.data.map((r) => ({
              date: new Date(r.created_at).getTime(),
              outcome: r.outcome,
              note: r.note ?? "",
              confidence: r.confidence ?? 3,
              causality: "",
            })).reverse();
            setHistory(serverHistory);
            storage.setJSON("bm_reflect_history", serverHistory);

            const reflectionCount = reflectionsRes.status === "fulfilled"
              ? (reflectionsRes.value.data?.length ?? 0)
              : 0;
            // Opening an exact saved receipt is a read, not a request for new coaching.
            const receiptView = new URLSearchParams(window.location.search).has("reflectionId");
            if (!receiptView && !restoredReceipt && reflectionCount >= 5) {
              try {
                const synthRes = await fetch("/api/ai/reflect-synthesis", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    history: serverHistory.slice(-10).map((h: { outcome: string; note: string; confidence: number; date: number }) => ({
                      outcome: h.outcome,
                      note: h.note,
                      confidence: h.confidence,
                      daysAgo: Math.round((Date.now() - h.date) / (1000 * 60 * 60 * 24)),
                    })),
                    stage: summariesRes.status === "fulfilled"
                      ? summariesRes.value.data?.[0]?.startup_stage ?? "Idea"
                      : "Idea",
                    streak: resolvedStreak,
                  }),
                });
                if (synthRes.ok) {
                  const synthData = await synthRes.json();
                  const synthesis = (synthData.data ?? synthData).synthesis ?? "";
                  if (synthesis) {
                    setHistorySynthesis(synthesis);
                    fetch("/api/founder-context", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ last_insight: synthesis }),
                    }).catch(() => {});
                  }
                }
              } catch {}
            }
          }
        }
      } catch {} finally { setCheckingDone(false); }
    })();
  }, []);

  async function handleFileExtract(file: File) {
    setExtracting(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/reflect/extract", { method: "POST", body: formData });
      if (res.ok) {
        const data = await res.json();
        if (data.what_tried)    setWhatTried(prev    => prev || data.what_tried);
        if (data.what_happened) setWhatHappened(prev => prev || data.what_happened);
        if (data.what_learned)  setWhatLearned(prev  => prev || data.what_learned);
        if (data.blocker)       setBlocker(prev       => prev || data.blocker);
        if (data.outcome)       setOutcome(prev       => prev || data.outcome);
      }
    } catch {}
    setExtracting(false);
  }

  const [voiceCheckin, setVoiceCheckin] = useState<VoiceCheckinScope | null>(null);
  const [voiceHint, setVoiceHint] = useState("");
  const voiceScopeVersion = useRef(0);
  useEffect(() => {
    const resetVoice = () => {
      voiceScopeVersion.current++;
      setVoiceCheckin(null);
      setVoiceHint("");
    };
    window.addEventListener(ACTIVE_PROJECT_CHANGED_EVENT, resetVoice);
    return () => window.removeEventListener(ACTIVE_PROJECT_CHANGED_EVENT, resetVoice);
  }, []);
  const [saveCheckFailed, setSaveCheckFailed] = useState(false);
  const [receiptMissing, setReceiptMissing] = useState(false);
  // Reopen today's saved reflection for this project (its local day), after a refresh or from another device.
  const writtenCheckinRef = useRef<{ projectId: string; dayKey: string; checkinId: string } | null>(null);
  async function loadSavedReflection(projectId: string) {
    const voiceVersion = ++voiceScopeVersion.current;
    writtenCheckinRef.current = null;
    setVoiceCheckin(null);
    setVoiceHint("");
    try {
      const location = new URL(window.location.href);
      const reflectionId = location.searchParams.get("reflectionId");
      const dayKey = reflectionId ? location.searchParams.get("dayKey") ?? "" : reflectDayKey();
      const params = new URLSearchParams({ projectId, dayKey });
      if (reflectionId) params.set("reflectionId", reflectionId);
      const res = await fetch(`/api/reflections/saved?${params}`);
      if (!res.ok) { setSaveCheckFailed(true); return; }
      const { reflection: r, checkin, checkinId, voiceCheckinId } = await res.json() as { checkinId?: string; voiceCheckinId?: string; checkin?: { action: string; outcome: Outcome } | null; reflection: null | { id: string; outcome: Outcome; what_tried?: string | null; what_happened?: string | null; what_learned?: string | null; blocker?: string | null; confidence?: number | null; today_action?: string | null; created_at: string } };
      if (voiceVersion !== voiceScopeVersion.current) return;
      setSaveCheckFailed(false);
      if (!r) {
        setReceiptMissing(Boolean(reflectionId));
        if (checkin && !reflectionId) {
          setTodayAction(checkin.action.slice(0, 2000));
          if (checkinId) writtenCheckinRef.current = { projectId, dayKey, checkinId };
          setOutcome(checkin.outcome);
          setOutcomeLocked(true);
          if (voiceCheckinId && voiceVersion === voiceScopeVersion.current) setVoiceCheckin({ projectId, dayKey, checkinId: voiceCheckinId });
        }
        return;
      }
      setReceipt(reflectionReceipt(r));
      setTodayAction(r.today_action ?? "");
      setOutcome(["completed", "partial", "blocked", "learned"].includes(r.outcome) ? r.outcome : null); setWhatTried(r.what_tried ?? ""); setWhatHappened(r.what_happened ?? ""); setWhatLearned(r.what_learned ?? ""); setBlocker(r.blocker ?? "");
      if (typeof r.confidence === "number") setConfidence(r.confidence);
      if (withinUndoWindow(String(r.created_at))) setSavedId(r.id); else setLockedEarlier(true);
      setDone(true);
      return true;
    } catch { setSaveCheckFailed(true); }
  }

  // Set synchronously, so a fast double tap cannot save the same reflection twice before the button disables.
  const submitLock = useRef(false);
  const [saveError, setSaveError] = useState("");
  async function handleSubmit() {
    if (!canSubmit || submitLock.current) return;
    submitLock.current = true;
    setSubmitting(true);
    const pin = writtenCheckinRef.current?.projectId === activeProjectId ? writtenCheckinRef.current : null;
    const attemptDay = (attemptDayRef.current ??= pin?.dayKey ?? reflectDayKey());
    try {
      const richNote = [
        whatTried    ? `Tried: ${whatTried}` : "",
        whatHappened ? `Result: ${whatHappened}` : "",
        whatLearned  ? `Learned: ${whatLearned}` : "",
        blocker      ? `Blocker: ${blocker}` : "",
      ].filter(Boolean).join(" | ");

      let caus = "";
      let next = "";
      let witness = "";
      let canonicalReceipt: ReflectionReceipt | null = null;
      let freshReceipt = false;
      let replayedReceipt = false;
      let confirmedStreak: number | undefined;
      // Only true when the server confirmed the reflection reached the account.
      let savedToAccount = false;
      setSaveError("");
      setFollowUpReceipt(null);
      try {
        const res = await fetch("/api/ai/reflect-action", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            outcome,
            note: richNote,
            what_tried: whatTried,
            what_happened: whatHappened,
            what_learned: whatLearned,
            blocker: blocker || undefined,
            confidence,
            stage: startupStage,
            todayAction,
            streak,
            projectId: activeProjectId,
            idempotencyKey: reflectKeyRef.current,
            checkinId: pin?.checkinId,
            signal: signal.kind && outcome !== "blocked" ? { kind: signal.kind, count: signal.kind === "none" ? 0 : signal.count } : undefined,
            proof: signal.kind && signal.kind !== "none" && outcome !== "blocked" && signal.proof?.trim() ? signal.proof.trim() : undefined,
            dayKey: attemptDay,
          }),
        });
        if (res.ok) {
          const d = await res.json();
          const payload = d.data ?? d;
          const receiptId = typeof payload.reflectionId === "string" && payload.reflectionId ? payload.reflectionId : null;
          savedToAccount = d.success === true && payload.notSaved !== true && receiptId !== null;
          if (!savedToAccount || !receiptId) throw new Error("Missing saved reflection receipt.");
          // Refresh progress only after the account confirms it saved.
          window.dispatchEvent(new CustomEvent("bm:pulse-refresh"));
          const candidate = reflectionReceipt(payload.receipt);
          canonicalReceipt = candidate?.id === receiptId ? candidate : null;
          // Only a newly committed receipt may grant local rewards or request a new follow-up.
          // A replay may represent an earlier version of this form, never the current edits.
          replayedReceipt = payload.replayed === true;
          freshReceipt = payload.replayed === false && Boolean(canonicalReceipt?.outcome);
          setReceipt(canonicalReceipt);
          if (canonicalReceipt && withinUndoWindow(canonicalReceipt.created_at)) setSavedId(receiptId);
          else if (canonicalReceipt) setLockedEarlier(true);
          setReceiptMissing(false);
          if (activeProjectId) {
            const location = new URL(window.location.href);
            location.searchParams.set("project", activeProjectId);
            location.searchParams.set("dayKey", attemptDay);
            location.searchParams.set("reflectionId", receiptId);
            window.history.replaceState(null, "", location);
          }
          // Only a confirmed receipt ends this save attempt.
          reflectKeyRef.current = newReflectKey();
          attemptDayRef.current = null;
          if (freshReceipt) {
            caus = typeof payload.causality === "string" ? payload.causality : "";
            next = typeof payload.nextAction === "string" ? payload.nextAction : "";
            witness = typeof payload.witnessed === "string" ? payload.witnessed : "";
            setReceiptAssessment([payload.outcomeAdjusted?.reason, payload.autoSignalNote, payload.signalTrustNote]
              .filter((note): note is string => typeof note === "string" && Boolean(note.trim())));
            if (typeof payload.streak === "number") setStreak(payload.streak);
            const activity: RecordedActivity = {};
            if (Number.isInteger(payload.confirmedStreak) && payload.confirmedStreak >= 0) {
              confirmedStreak = payload.confirmedStreak;
              activity.streak = confirmedStreak;
            }
            if (Number.isFinite(payload.momentum?.before) && Number.isFinite(payload.momentum?.after)) {
              activity.momentum = { before: payload.momentum.before, after: payload.momentum.after };
            }
            if (activity.streak !== undefined || activity.momentum) setRecordedActivity(activity);
            if (payload.confidenceAdjustment) setConfidenceAdjustment(payload.confidenceAdjustment);
          }
        }
      } catch {}
      if (!savedToAccount) {
        // Keep what the founder wrote and say so; do not mark anything done or count it.
        setSaveError("This did not reach your account, so it is not saved yet. What you wrote is still here. Check your connection and press Save again.");
        return;
      }
      setCausality(caus);
      setWitnessed(witness);
      setNextAction(next);
      // A replay confirms the original reflection, but must not inflate local rewards,
      // write current draft contents into history, or schedule a second reminder.
      if (!freshReceipt || !canonicalReceipt?.outcome) {
        storage.set(`bm_reflect_done_${attemptDay}`, "1");
        if (followUp.choice) setFollowUpReceipt({ status: replayedReceipt ? "replayed" : "unconfirmed" });
        broadcastTabEvent({ type: "reflection_done", date: attemptDay });
        setDone(true);
        return;
      }
      const confirmedOutcome = canonicalReceipt.outcome;
      const entry = { date: Date.now(), outcome: confirmedOutcome, note: richNote, confidence, causality: caus };
      const newHistory = [...history, entry].slice(-30);
      setHistory(newHistory);
      storage.setJSON("bm_reflect_history", newHistory);
      // A late receipt belongs to its original day. Do not overwrite the
      // account-global Today snapshot or a newer day's completion marker.
      if (attemptDay === reflectDayKey()) {
        persistBehaviorState({
          today_action: { action: canonicalReceipt.today_action, outcome: confirmedOutcome, note: richNote, confidence, witnessed: witness, date: attemptDay },
          reflect_done_date: attemptDay,
        });
      }
      const stats = getAchievementStats();
      updateAchievementStats({ ...stats, reflectionsLogged: (stats.reflectionsLogged ?? 0) + 1 });
      checkAndUnlockAchievements();

      if (confirmedStreak !== undefined) {
        updateAchievementStats({ ...getAchievementStats(), streak: confirmedStreak });
        notifyStreakMilestone(confirmedStreak);
      }

      trackFunnelStep("first_reflect");
      storage.set(`bm_reflect_done_${attemptDay}`, "1");
      try {
        const countKey = `bm_reflection_count_${attemptDay}`;
        const prev = parseInt(storage.get(countKey) ?? "0", 10);
        storage.set(countKey, String(prev + 1));
      } catch {}
      if (userId) storage.set(`bm_last_reflection_ts_${userId}`, Date.now().toString());
      broadcastTabEvent({ type: "reflection_done", date: attemptDay });
      try { window.dispatchEvent(new CustomEvent("bm:loop-refresh")); } catch { /* status bar catches up on next load */ }

      const modalSource = shouldShowTestimonialModal(confirmedStreak ?? 0, confirmedOutcome, confidence);
      if (modalSource) setTestimonialSource(modalSource);

      if (followUp.choice) {
        const measure = (followUp.measure.trim() || "what came back from this").slice(0, 300);
        let followUpStatus: FollowUpReceipt = { status: "unconfirmed" };
        try {
          const response = await fetch("/api/today/loops", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              task_text: (canonicalReceipt.today_action || canonicalReceipt.what_tried).slice(0, 500),
              measure,
              choice: followUp.choice,
              projectId: activeProjectId ?? null,
            }),
            signal: AbortSignal.timeout(10_000),
          });
          const result = response.ok ? await response.json() : null;
          // Never display a promise from an HTTP status alone. A duplicate
          // should report its actual existing due date, not a new requested time.
          if (result?.ok === true && typeof result.id === "string" && result.id
            && typeof result.due_at === "string" && Number.isFinite(Date.parse(result.due_at))) {
            followUpStatus = { status: result.duplicate ? "existing" : "saved", dueAt: result.due_at, measure };
          }
        } catch { /* the reflection is saved; the reminder remains unconfirmed */ }
        setFollowUpReceipt(followUpStatus);
      }
      setDone(true);
    } finally { setSubmitting(false); submitLock.current = false; }
  }

  if (checkingDone) return <div aria-busy="true" style={{ maxWidth: 560, margin: "0 auto", padding: "48px clamp(12px, 5vw, 24px)", color: "var(--bm-text3)", fontSize: 14 }}>Checking today&apos;s reflection...</div>;
  if (done) {
    return (
      <div style={{ maxWidth: 600, width: "100%", minWidth: 0, margin: "0 auto", padding: "12px clamp(8px, 3vw, 20px) 32px" }}>
        <ReflectionCompletion
          receipt={receipt}
          assessment={receiptAssessment.map(sanitizeOutput)}
          witnessed={sanitizeOutput(witnessed)}
          causality={sanitizeOutput(causality)}
          nextAction={sanitizeOutput(nextAction)}
          confidenceAdjustment={confidenceAdjustment}
          followUp={followUpReceipt}
          activity={recordedActivity}
          onOverview={() => router.push("/overview")}
          onToday={() => router.push("/today")}
          footer={<>
        {!savedId && lockedEarlier && (
          <p style={{ marginBottom: 12, fontSize: 13, color: "var(--bm-text3)" }}>You already reflected today. A reflection can be undone and rewritten for 30 minutes after saving. After that it stays in the record. Tomorrow you can write a new one.</p>
        )}
        {savedId && (
          <div style={{ marginBottom: 12, fontSize: 13, color: "var(--bm-text3)" }}>
            Want to change it?{" "}
            <button type="button" style={{ minHeight: 32, textDecoration: "underline", color: "var(--bm-text)" }} onClick={async () => {
              const r = await fetch("/api/reflections/undo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: savedId }) }).then((x) => x.json()).catch(() => null);
              if (r?.success) {
                const location = new URL(window.location.href);
                location.searchParams.delete("reflectionId");
                location.searchParams.delete("dayKey");
                window.history.replaceState(null, "", location);
                setSavedId(null); setReceipt(null); setReceiptAssessment([]); setDone(false); setUndoMsg("");
                setWitnessed(""); setCausality(""); setNextAction(""); setConfidenceAdjustment(undefined);
                setFollowUpReceipt(null); setFollowUp({ choice: null, measure: "" });
                setRecordedActivity(undefined); setTestimonialSource(null); setTestimonialOpen(false);
              } else setUndoMsg(r?.error ?? "Could not undo that.");
            }}>Undo it</button>
            <span style={{ display: "block", marginTop: 2 }}>Undo removes the reflection so you can write it again. It reopens its task and puts your streak back. Momentum and the learning log are not rolled back.</span>
            {undoMsg && <span role="alert" style={{ display: "block", color: "var(--bm-red)" }}>{undoMsg}</span>}
          </div>
        )}
        {testimonialSource && (
          <button type="button" className="min-h-9 text-sm text-[var(--bm-text2)] underline" onClick={() => setTestimonialOpen(true)}>Share feedback on BuildMind</button>
        )}
          </>}
        />

        {testimonialOpen && testimonialSource && (
          <TestimonialModal
            source={testimonialSource}
            streak={streak}
            stage={startupStage}
            onClose={() => {
              markTestimonialAsked(testimonialSource);
              setTestimonialOpen(false);
              setTestimonialSource(null);
            }}
          />
        )}
      </div>
    );
  }

  const typedVoiceDraft = {
    whatTried, whatHappened, whatLearned,
    ...(outcome === "blocked" || outcome === "partial" ? { blocker } : {}),
  };

  return (
    <div className="reflection-page">
      <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="mb-6">
        <PageHeader
          eyebrow="Decision loop"
          title="Close the loop"
          subtitle={todayAction ? "Record what happened so tomorrow's decision can adapt." : "Record the evidence from today's work."}
          action={
            streak > 0 ? (
              <span className="inline-flex h-9 items-center gap-1.5 rounded-[var(--r-xl)] border border-[var(--bm-border)] bg-[var(--bm-bg2)] px-3 text-[11px] font-bold text-[var(--bm-amber)]">
                <Flame size={13} />
                {streak}d
              </span>
            ) : null
          }
        />
      </motion.div>

      {receiptMissing && (
        <p role="status" className="mb-3 text-sm text-[var(--bm-text2)]">This saved reflection is no longer available for this project.</p>
      )}
      {saveCheckFailed && (
        <p role="status" style={{ marginBottom: 12, fontSize: 13, color: "var(--bm-text3)" }}>We couldn't check whether you already saved a reflection for this project today. If you did, saving now would add another one.</p>
      )}
      <div className="reflection-workspace">
      <div className="reflection-main">
      {historySynthesis && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.04 }}
          style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 16, padding: "16px 18px", marginBottom: 16 }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: "var(--bm-accent)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8, display: "flex", alignItems: "center", gap: 5 }}>
            <Brain size={10} /> Pattern across your reflections
          </div>
          <p style={{ fontSize: 13, color: "var(--bm-text2)", lineHeight: 1.6, margin: 0 }}>{sanitizeOutput(historySynthesis)}</p>
        </motion.div>
      )}

      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06 }}
        style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", borderRadius: 12, overflow: "hidden", marginBottom: 12 }}>
        <div style={{ padding: "11px clamp(14px, 4vw, 22px)", borderBottom: "1px solid var(--bm-border)", fontFamily: "'DM Mono', monospace", fontSize: 10, fontWeight: 600, color: "var(--bm-text3)", textTransform: "uppercase", letterSpacing: "0.1em" }}>
          Today&apos;s outcome
        </div>
        <div style={{ padding: "16px clamp(14px, 4vw, 22px) 18px" }}>
        <div style={{ fontSize: 14, fontWeight: 650, color: "var(--bm-text)", marginBottom: 4 }}>What happened?</div>
        {todayAction && <p style={{ margin: "0 0 8px", fontSize: 13, overflowWrap: "anywhere", color: "var(--bm-text2)" }}>{todayAction}</p>}
        {outcomeLocked && (
          <div style={{ fontSize: 11, color: "var(--bm-text3)", marginBottom: 10 }}>
            Set from today's check-in — your momentum and streak were already updated for this outcome.
          </div>
        )}
        <div style={{ marginTop: outcomeLocked ? 0 : 14 }}>
          <OutcomePicker outcome={outcome} locked={outcomeLocked} onChange={setOutcome} />
        </div>
        </div>
      </motion.div>

      <details className="reflection-attachments">
        <summary>{uploadedFile ? "Attached file · " + uploadedFile.name : "Add supporting evidence"}</summary>
      {outcome !== "blocked" && (
        <a href="#reflection-evidence" className="mb-3 inline-flex min-h-11 items-center gap-2 rounded-[var(--r-md)] border border-[var(--bm-border)] bg-[var(--bm-bg2)] px-3.5 text-sm font-medium text-[var(--bm-text)]">
          <ImagePlus size={16} aria-hidden="true" /> Add screenshot evidence
        </a>
      )}
      <button type="button"
        style={{ width: "100%", textAlign: "left", color: "var(--bm-text)", border: "1px dashed var(--bm-border2)", borderRadius: 12, padding: "12px 16px", marginBottom: 12, display: "flex", alignItems: "center", gap: 10, cursor: "pointer", background: uploadedFile ? "var(--bm-bg2)" : "transparent" }}
        onClick={() => document.getElementById("reflect-file-input")?.click()}>
        <span style={{ fontSize: 18 }}>📎</span>
        <span style={{ flex: 1 }}>
          <span style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--bm-text2)" }}>
            {extracting ? "Extracting data from file…" : uploadedFile ? uploadedFile.name : "Upload markdown, CSV, or text log"}
          </span>
          <span style={{ display: "block", fontSize: 11, color: "var(--bm-text4)", marginTop: 2 }}>AI will extract your data points automatically</span>
        </span>
        {uploadedFile && !extracting && <span style={{ fontSize: 11, color: "var(--bm-green)", fontWeight: 700 }}>✓ Done</span>}
      </button>

      <input id="reflect-file-input" type="file" accept=".md,.csv,.txt" style={{ display: "none" }}
        onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; setUploadedFile(file); await handleFileExtract(file); }} />

      </details>
      <ReflectionInputMode voice={voiceCheckin && voiceCheckin.projectId === activeProjectId && voiceCheckin.dayKey === reflectDayKey() ? {
        scope: JSON.stringify([userId, voiceCheckin.projectId, voiceCheckin.checkinId, voiceCheckin.dayKey]),
        review: {
          typedDraft: typedVoiceDraft,
          disclosure: "Audio stays in this tab until you choose Prepare editable transcript. That sends it to OpenAI for transcription. BuildMind does not save the recording.",
          transcribe: (audio, abort) => {
            if (voiceCheckin.dayKey !== reflectDayKey()) return Promise.reject(new Error("The check-in day changed."));
            return transcribeReflectionVoice(voiceCheckin, audio, abort);
          },
          onUseText: (draft) => {
            if (voiceCheckin.dayKey !== reflectDayKey()) {
              setVoiceHint("The check-in day changed. Reload before using a voice note.");
              return false;
            }
            const current = typedVoiceDraft;
            const result = applyVoiceDraft(current, draft);
            const first = Object.values(REFLECTION_VOICE_DESTINATIONS)
              .find(({ field }) => result.next[field] !== current[field])?.field;
            if (!first) return false;
            const pending = result.skipped.length;
            setVoiceHint(`Added to ${result.added} ${result.added === 1 ? "field" : "fields"}.${
              pending ? ` ${pending} ${pending === 1 ? "suggestion stays" : "suggestions stay"} in Mic.` : ""
            } Not saved yet.`);
            setWhatTried(result.next.whatTried); setWhatHappened(result.next.whatHappened); setWhatLearned(result.next.whatLearned);
            if (result.next.blocker !== undefined) setBlocker(result.next.blocker);
            return { focus: first, keepDraft: pending > 0 };
          },
        },
      } : undefined}>
      {(["what_tried", "what_happened", "what_learned", ...(outcome === "blocked" || outcome === "partial" ? ["blocker"] : [])] as const).map((field) => {
        const cfg = {
          what_tried:    { field: REFLECTION_VOICE_DESTINATIONS.action.field, label: REFLECTION_VOICE_DESTINATIONS.action.label,     required: true,  placeholder: "Specific action: posted on Reddit r/indiehackers, cold-emailed 5 founders…", value: whatTried,     set: setWhatTried },
          what_happened: { field: REFLECTION_VOICE_DESTINATIONS.outcome.field, label: REFLECTION_VOICE_DESTINATIONS.outcome.label,      required: outcome === "completed", placeholder: "Numbers if possible: 3 replies, 0 signups, 1 interested DM, post got 47 upvotes…", value: whatHappened,  set: setWhatHappened },
          what_learned:  { field: REFLECTION_VOICE_DESTINATIONS.takeaway.field, label: REFLECTION_VOICE_DESTINATIONS.takeaway.label,            required: false, placeholder: "Insight you can act on tomorrow: founders want X not Y, the problem is actually Z…", value: whatLearned,   set: setWhatLearned },
          blocker:       { field: REFLECTION_VOICE_DESTINATIONS.blocker.field, label: outcome === "blocked" ? REFLECTION_VOICE_DESTINATIONS.blocker.label : "What got in the way of finishing?",  required: outcome === "blocked", placeholder: "Specific blocker — not 'motivation', but: can't find users, auth keeps failing…", value: blocker,       set: setBlocker },
        }[field];
        if (!cfg) return null;
        return <ReflectionField key={field} field={cfg.field} label={cfg.label} required={cfg.required} placeholder={cfg.placeholder} value={cfg.value} onChange={cfg.set} />;
      })}

      </ReflectionInputMode>
      {voiceHint && <p role="status" style={{ margin: "0 0 12px", fontSize: 13, color: "var(--bm-text2)" }}>{voiceHint}</p>}

      </div>
      <aside className="reflection-review" aria-label="Review your reflection">
      {outcome && outcome !== "blocked" && <ResolveTest projectId={activeProjectId} />}

      {outcome !== "blocked" && <SignalPicker value={signal} onChange={setSignal} />}

      <FollowUpPicker task={todayAction || whatTried} texts={[whatTried, whatHappened, blocker]} value={followUp} onChange={setFollowUp} />

      <ConfidenceSelector value={confidence} onChange={setConfidence} />

      <motion.button whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.98 }} onClick={handleSubmit} disabled={!canSubmit || submitting}
        style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, width: "100%", padding: "13px 0", borderRadius: 8, border: "none", background: !canSubmit ? "var(--bm-bg4)" : "var(--bm-accent)", color: !canSubmit ? "var(--bm-text3)" : "#fff", fontWeight: 700, fontSize: 14, cursor: !canSubmit || submitting ? "not-allowed" : "pointer", fontFamily: "inherit" }}>
        {submitting ? "Saving reflection…" : <>Save reflection <ArrowRight size={16} /></>}
      </motion.button>
      {saveError && <p role="alert" style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--bm-red)" }}>{saveError}</p>}
      </aside>
      </div>
    </div>
  );
                                }
