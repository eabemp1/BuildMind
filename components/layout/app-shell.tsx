"use client";

import { motion, AnimatePresence } from "framer-motion";
import { useState, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import Sidebar, { SidebarContent } from "@/components/layout/sidebar";
import { RailContext } from "@/components/layout/sidebar-nav";
import { PublishTodayFocus, TodayFocusContext, type TodayFocus } from "./TodayFocus";
import Topbar from "@/components/layout/topbar";
import { trackPageView, trackFunnelStep } from "@/lib/onboarding-analytics";
import { firstTouch } from "@/lib/funnel/source";
import { signOutToLogin } from "@/lib/auth/sessionNavigation";
import { TrialBanner } from "@/components/TrialBanner";
import FirstStepBanner from "@/components/FirstStepBanner";
import { storage } from "@/lib/storage";
import { taskStripLabel } from "@/lib/taskOutcome";
import { cachedRead } from "@/lib/shellCache";
import { fetchBehaviorState } from "@/lib/userBehaviorState";
import dynamic from "next/dynamic";
const CommandPalette = dynamic(() => import("@/components/CommandPalette"), { ssr: false });
import { SidePaneProvider, useSidePane } from "@/components/layout/side-pane-context";
import SidePaneHost from "@/components/layout/side-pane";

// REC 4.2: Persistent daily loop status bar
function DailyLoopStatusBar() {
  const [loopState, setLoopState] = useState<{
    dayOfWeek: number;
    taskDone: boolean;
    taskOutcome: string | null;
    reflectionDone: boolean;
    hoursUntilBriefing: number;
  } | null>(null);

  // Re-read the local flags when a page marks the task or reflection done, so
  // the bar never lags behind the page the founder is looking at.
  useEffect(() => {
    const refresh = () => {
      const today = new Date().toISOString().slice(0, 10);
      setLoopState((prev) => prev && ({
        ...prev,
        taskDone: prev.taskDone || storage.get(`bm_task_done_${today}`) === "1",
        taskOutcome: storage.get(`bm_task_outcome_${today}`) ?? prev.taskOutcome,
        reflectionDone: prev.reflectionDone || storage.get(`bm_reflect_done_${today}`) === "1",
      }));
    };
    window.addEventListener("bm:loop-refresh", refresh);
    return () => window.removeEventListener("bm:loop-refresh", refresh);
  }, []);

  useEffect(() => {
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0=Sun, 1=Mon...
    const hoursUntilBriefing = now.getHours() < 7
      ? 7 - now.getHours()
      : 24 - now.getHours() + 7;

    const today = now.toISOString().slice(0, 10);
    const taskDone = storage.get(`bm_task_done_${today}`) === "1";
    const reflectionDone = storage.get(`bm_reflect_done_${today}`) === "1";
    const taskOutcome = storage.get(`bm_task_outcome_${today}`);

    setLoopState({ dayOfWeek, taskDone, taskOutcome, reflectionDone, hoursUntilBriefing });
    cachedRead("behavior-loop", 60_000, () => fetchBehaviorState<{ checkin_done_date: string; reflect_done_date: string }>([
      "checkin_done_date",
      "reflect_done_date",
    ])).then((values) => {
      setLoopState({
        dayOfWeek,
        taskDone: values.checkin_done_date === today || taskDone,
        taskOutcome,
        reflectionDone: values.reflect_done_date === today || reflectionDone,
        hoursUntilBriefing,
      });
    }).catch(() => {});
  }, []);

  if (!loopState) return null;

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const dayLabel = dayNames[loopState.dayOfWeek];
  const briefingNote = loopState.hoursUntilBriefing <= 2
    ? "Briefing arriving soon"
    : `Briefing at 7am`;

  return (
    <div className="hidden sm:flex" style={{
      borderBottom: "1px solid var(--bm-border)",
      background: "var(--bm-bg)",
      padding: "5px 12px",
      alignItems: "center",
      gap: 10,
      fontSize: 11,
      color: "var(--bm-text2)",
      overflowX: "auto",
      whiteSpace: "nowrap",
      scrollbarWidth: "none",
    }}>
      <span style={{ color: "var(--bm-text3)", fontWeight: 600 }}>{dayLabel}</span>
      <span style={{ color: "var(--bm-border2)" }}>·</span>
      <span>
        Task:{" "}
        <span style={{ color: loopState.taskDone ? "var(--bm-accent)" : "var(--bm-text2)", fontWeight: loopState.taskDone ? 500 : 400 }}>
          {taskStripLabel(loopState.taskDone, loopState.taskOutcome)}
        </span>
      </span>
      <span style={{ color: "var(--bm-border2)" }}>·</span>
      <span>
        Reflection:{" "}
        <span style={{ color: loopState.reflectionDone ? "var(--bm-accent)" : "var(--bm-text2)", fontWeight: loopState.reflectionDone ? 500 : 400 }}>
          {loopState.reflectionDone ? "done" : "pending"}
        </span>
      </span>
      <span style={{ color: "var(--bm-border2)" }}>·</span>
      <span>{briefingNote}</span>
    </div>
  );
}

const PATH_TO_FUNNEL: Record<string, Parameters<typeof trackFunnelStep>[0]> = {
  "/today":   "first_today",
  "/reports": "first_report",
  "/upgrade": "upgrade_seen",
};

const NAV_KEY = "bm_nav_open";

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <SidePaneProvider>
      <AppShellInner>{children}</AppShellInner>
    </SidePaneProvider>
  );
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<TodayFocus>("pending");
  const [mobileOpen, setMobileOpen] = useState(false);
  // Desktop sidebar rests as a slim icon rail and expands over the page while the
  // pointer is near it (like Supabase). navOpen means "pinned open" (Ctrl+B / the
  // topbar button); unpinned is the default.
  const [navOpen, setNavOpen] = useState(false);
  const [hovering, setHovering] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverIntent = (on: boolean) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setHovering(on), on ? 90 : 220);
  };
  const { pane, openPane, closePane } = useSidePane();
  // When the sidebar was closed automatically to make room for the pane, it
  // comes back when the pane closes. A sidebar the founder closed stays closed.
  const autoClosed = useRef(false);
  const pathname = usePathname();
  const router = useRouter();

  // ── 14-Day Free Trial state ───────────────────────────────────────────────
  const [trialDaysRemaining, setTrialDaysRemaining] = useState(0);

  useEffect(() => {
    // Fetch authoritative trial state from billing/status once per page.
    cachedRead("billing-status", 5 * 60_000, () =>
      fetch("/api/billing/status", { cache: "no-store" }).then(r => (r.ok ? r.json() : null)),
    )
      .then((d: { trial?: { active?: boolean; expired?: boolean; daysRemaining?: number } } | null) => {
        if (!d?.trial) return;
        if (d.trial.active) {
          setTrialDaysRemaining(d.trial.daysRemaining ?? 0);
        } else {
          setTrialDaysRemaining(0);
        }
      })
      .catch(() => {});
  }, [pathname]);

  useEffect(() => {
    // Only an explicit "pinned open" survives; everyone else gets the auto rail.
    try { if (window.localStorage.getItem(NAV_KEY) === "1") setNavOpen(true); } catch { /* ignore */ }
  }, []);

  const setNav = (open: boolean, remember = true) => {
    setNavOpen(open);
    if (remember) { try { window.localStorage.setItem(NAV_KEY, open ? "1" : "0"); } catch { /* ignore */ } }
  };

  function toggleSidebar() {
    if (typeof window !== "undefined" && window.innerWidth >= 768) { autoClosed.current = false; setNav(!navOpen); }
    else setMobileOpen((p) => !p);
  }

  // Make room: opening a pane on a mid-size screen tucks the sidebar away.
  useEffect(() => {
    if (pane && navOpen && typeof window !== "undefined" && window.innerWidth >= 1024 && window.innerWidth < 1500) {
      autoClosed.current = true;
      setNavOpen(false);
    } else if (!pane && autoClosed.current) {
      autoClosed.current = false;
      setNavOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane]);

  // Shortcuts: Ctrl/Cmd+B toggles the sidebar, Ctrl/Cmd+J toggles the coach pane.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() === "b") { e.preventDefault(); toggleSidebar(); }
      if (e.key.toLowerCase() === "j") { e.preventDefault(); if (pane?.kind === "coach") closePane(); else openPane({ kind: "coach" }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    try {
      trackPageView(pathname);
      const step = PATH_TO_FUNNEL[pathname];
      if (step) trackFunnelStep(step);
      // The signup event carries the visitor's first-touch source, so signups can be split by where they came from.
      // The report only credits it to accounts created within two days of it.
      const t = firstTouch();
      if (t) trackFunnelStep("signup", { source: t.source, vid: t.vid });
    } catch {}
  }, [pathname]);

  const focus = pathname === "/today" ? mode : "full";
  const roomy = ["/today", "/work", "/reflect", "/insights", "/progress"].includes(pathname);

  async function handleSignOut() { await signOutToLogin(); }

  return (
    <PublishTodayFocus.Provider value={setMode}>
    <TodayFocusContext.Provider value={focus}>
    <div className="relative flex h-dvh min-h-dvh overflow-hidden" style={{ background: "var(--bm-bg)" }}>
      <a href="#main-content" className="bm-skip-link">Skip to main content</a>

      {/* ── Sidebar — desktop: icon rail that expands on hover; pinned = pushes the page ── */}
      <motion.aside className="relative z-40 hidden h-dvh shrink-0 md:block"
             initial={false}
             animate={{ width: navOpen ? 220 : 56 }}
             transition={{ type: "spring", stiffness: 380, damping: 38 }}>
        <motion.div
          className="absolute inset-y-0 left-0 overflow-hidden"
          initial={false}
          animate={{ width: navOpen || hovering ? 220 : 56 }}
          transition={{ type: "spring", stiffness: 420, damping: 40 }}
          style={{ borderRight: "1px solid var(--bm-border)", background: "var(--bm-bg2)", boxShadow: hovering && !navOpen ? "0 0 0 1px var(--bm-border)" : "none" }}
          onMouseEnter={() => hoverIntent(true)}
          onMouseLeave={() => hoverIntent(false)}
          onFocusCapture={() => hoverIntent(true)}
          onBlurCapture={() => hoverIntent(false)}
        >
          <RailContext.Provider value={!(navOpen || hovering)}>
            <div style={{ width: navOpen || hovering ? 220 : 56, height: "100%" }}>
              <Sidebar />
            </div>
          </RailContext.Provider>
        </motion.div>
      </motion.aside>

      {/* ── Sidebar — mobile overlay ── */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-40 flex md:hidden">
            <motion.div
              className="absolute inset-0"
              style={{ background: "rgba(7,8,10,0.75)", backdropFilter: "blur(6px)" }}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
            />
            <motion.div
              className="relative h-full w-[220px] overflow-hidden"
              style={{ borderRight: "1px solid var(--bm-border)", background: "var(--bm-bg2)" }}
              initial={{ x: -270 }} animate={{ x: 0 }} exit={{ x: -270 }}
              transition={{ type: "spring", stiffness: 340, damping: 30 }}
            >
              <SidebarContent
                onNavClick={() => setMobileOpen(false)}
                onSignOut={handleSignOut}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── Main (shrinks when a side pane is open) ── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topbar */}
        <header
          className="sticky top-0 z-30"
          style={{
            height: 50,
            borderBottom: "1px solid var(--bm-border)",
            background: "color-mix(in srgb, var(--bm-bg) 94%, transparent)",
            backdropFilter: "blur(20px)",
          }}
        >
          <Topbar onToggleSidebar={toggleSidebar} navOpen={navOpen} />
        </header>

        {/* REC 4.2: Persistent daily loop status bar — visible from every dashboard page */}
        {focus === "full" && <DailyLoopStatusBar />}

        {/* ── 14-Day Free Trial banner (active trial) ── */}
        {trialDaysRemaining > 0 && (
          // On phones the banner moves inside the scrolling page (below) so it scrolls away
          // instead of taking ~80px of a small screen permanently.
          <div className="hidden sm:block" style={{ padding: "8px 16px 0" }}>
            <TrialBanner daysRemaining={trialDaysRemaining} />
          </div>
        )}

        {/* Page */}
        {/* min-w-0 + overflow-x-hidden: a flex child cannot shrink below its widest
            content by default, so one wide card made the whole page scroll
            sideways on phones (Today). */}
        <CommandPalette />
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 outline-none overflow-y-auto overflow-x-hidden px-3 py-5 sm:px-8 sm:py-8">
          {trialDaysRemaining > 0 && (
            <div className="mb-4 sm:hidden"><TrialBanner daysRemaining={trialDaysRemaining} /></div>
          )}
          <div style={{ maxWidth: roomy ? 1240 : 1120, margin: "0 auto", width: "100%", minWidth: 0 }}><FirstStepBanner />{children}</div>
        </main>
      </div>

      {/* ── Side pane: coach, insights, projects, agent output ── */}
      <SidePaneHost />
    </div>
    </TodayFocusContext.Provider>
    </PublishTodayFocus.Provider>
  );
}
