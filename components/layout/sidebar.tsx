/**
 * components/layout/sidebar.tsx  (refactored — Fix 4)
 *
 * Reduced from 687 → ~290 lines by extracting:
 *   • Nav config, pure atoms, and NavItem → sidebar-nav.tsx
 *
 * This file now contains only:
 *   • SidebarUser     — user card + sign-out button
 *   • SidebarContent  — composed layout (nav loop, admin links, bottom bar)
 *   • Sidebar (default export) — desktop always-visible + mobile slide-in
 */
"use client";

import { useTodayFocus, visibleTodayLink } from "./TodayFocus";
import { cachedRead } from "@/lib/shellCache";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Shield,
  Menu, X, Sun, Moon, LogOut, ChevronRight, ChevronDown, Sparkles, Users,
} from "lucide-react";
import { getUnseenCount } from "@/lib/achievements";
import { type Plan, syncStreakFromServer } from "@/lib/plan";
import { useActiveProjectId } from "@/lib/queries";
import { usePlan } from "@/lib/usePlan";
import { useTheme } from "@/components/layout/theme-provider";
import AIUsageBadge from "@/components/AIUsageBadge";
import { createClient } from "@/lib/supabase/client";
import { signOutToLogin } from "@/lib/auth/sessionNavigation";
import {
  NAV, NAV_ANIM_CSS, hasPlanAccess, SectionLabel, SidebarLogo, NavItem, useRail,
} from "@/components/layout/sidebar-nav";
import { getTasksCompleted, syncTasksCompletedFromServer } from "@/lib/nav-config";
import { storage } from "@/lib/storage";

// ── User card at bottom ───────────────────────────────────────────────────────
function SidebarUser({ onSignOut }: { onSignOut: () => void }) {
  const { plan } = usePlan();
  const rail = useRail();
  const [user, setUser] = useState<{ email?: string; user_metadata?: Record<string, unknown> } | null>(null);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => setUser(data.user));
  }, []);

  const displayName =
    (user?.user_metadata?.full_name as string) ||
    (user?.user_metadata?.name as string) ||
    user?.email?.split("@")[0] ||
    "Founder";

  const initials = displayName
    .split(" ")
    .map((w: string) => w[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  if (rail) {
    return (
      <div className="mx-2 flex items-center justify-center py-1" title={displayName}>
        <div
          className="flex h-8 w-8 items-center justify-center rounded-md text-xs font-medium"
          style={{ background: "var(--bm-bg4)", color: "var(--bm-text2)", border: "1px solid var(--bm-border)" }}
        >
          {initials}
        </div>
      </div>
    );
  }

  return (
    <div
      className="mx-3 flex items-center gap-2.5 rounded-lg px-3 py-2.5"
      style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)" }}
    >
      <div
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-medium"
        style={{ background: "var(--bm-bg4)", color: "var(--bm-text2)", border: "1px solid var(--bm-border)" }}
      >
        {initials}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium truncate" style={{ color: "var(--bm-text)" }}>
          {displayName}
        </p>
        <span
          className="inline-block text-[9px] font-normal px-1.5 py-0.5 rounded mt-0.5 font-mono"
          style={
            plan === "builder"
              ? { background: "var(--bm-bg4)", color: "var(--bm-text2)", border: "1px solid var(--bm-border)" }
              : { background: "var(--bm-bg)", color: "var(--bm-text4)" }
          }
        >
          {plan === "builder" ? "Builder" : "Free"}
        </span>
      </div>
      <button
        onClick={onSignOut}
        className="rounded-md p-1.5 transition-colors"
        style={{ color: "var(--bm-text3)" }}
        title="Sign out"
        onMouseEnter={(e) => { e.currentTarget.style.color = "var(--bm-text2)"; e.currentTarget.style.background = "transparent"; }}
        onMouseLeave={(e) => { e.currentTarget.style.color = "var(--bm-text3)"; e.currentTarget.style.background = "transparent"; }}
      >
        <LogOut size={14} />
      </button>
    </div>
  );
}

// ── Sidebar content (used on both desktop & mobile slide-in) ──────────────────
export function SidebarContent({ onNavClick, onSignOut }: { onNavClick?: () => void; onSignOut: () => void }) {
  const pathname = usePathname();
  const { plan } = usePlan();
  const { theme, toggle } = useTheme();
  const rail = useRail();
  const [isAdmin, setIsAdmin] = useState(false);
  const [reflectPending, setReflectPending] = useState(false);
  const [unseenBadges, setUnseenBadges] = useState(0);
  const [streakDays, setStreakDays] = useState(0);
  const [founderMenuOpen, setFounderMenuOpen] = useState(false);
  // Init to 99 so nav items render unlocked immediately on new devices.
  // syncTasksCompletedFromServer() overwrites with the real server value on mount.
  const [tasksCompleted, setTasksCompleted] = useState(99);
  // Page-coherence nav badges — see lib/crossPageSignals.ts.
  const [crossPageBadges, setCrossPageBadges] = useState<Record<string, string>>({});
  const activeProjectId = useActiveProjectId();

  useEffect(() => {
    const qs = activeProjectId ? `?projectId=${encodeURIComponent(activeProjectId)}` : "";
    cachedRead(`signals:${qs}`, 2 * 60_000, () =>
      fetch(`/api/cross-page-signals${qs}`).then((r) => (r.ok ? r.json() : null)),
    )
      .then((json: { signals?: Array<{ page: string; href: string; badge: string }> } | null) => {
        if (!json?.signals) return;
        // Keyed by the STATIC nav href (e.g. "/projects"), not each
        // signal's own href (which for "projects" is a dynamic
        // "/projects/{id}" deep link used elsewhere, e.g. a Today
        // callout) — so the badge actually matches up against the fixed
        // entries in lib/nav-config.ts's NAV array.
        const NAV_HREF_BY_PAGE: Record<string, string> = {
          progress: "/progress",
          "founder-mirror": "/founder-mirror",
          projects: "/projects",
        };
        const map: Record<string, string> = {};
        for (const s of json.signals) {
          const navHref = NAV_HREF_BY_PAGE[s.page];
          if (navHref) map[navHref] = s.badge;
        }
        setCrossPageBadges(map);
      })
      .catch(() => {});
  }, [activeProjectId]);

  useEffect(() => {
    const checkPending = () => {
      try {
        setReflectPending(storage.get("bm_reflect_pending") === "true");
        setUnseenBadges(getUnseenCount());
        setTasksCompleted(prev => Math.max(prev, getTasksCompleted()));
      } catch {}
      const supabase = createClient();
      // getSession reads the local cookie/storage (no network); identity here
      // only scopes local storage, the server re-verifies every real request.
      supabase.auth.getSession().then(({ data }) => {
        if (data.session?.user?.id) {
          storage.onSignIn(data.session.user.id);
          cachedRead("streak", 60_000, () => syncStreakFromServer()).then(s => setStreakDays(s)).catch(() => {});
        }
      }).catch(() => {});
    };
    const handleStreakUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ streak: number }>).detail;
      if (typeof detail?.streak === "number") {
        setStreakDays(detail.streak);
      } else {
        syncStreakFromServer().then(s => setStreakDays(s)).catch(() => {});
      }
    };
    checkPending();
    // Sync tasks_completed_total from Supabase so progressive unlock survives device switches
    void cachedRead("tasks-completed", 60_000, () => syncTasksCompletedFromServer()).then(checkPending);
    window.addEventListener("storage", checkPending);
    window.addEventListener("bm_streak_updated", handleStreakUpdated);
    let interval = setInterval(checkPending, 8000);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        clearInterval(interval);
      } else {
        checkPending();
        interval = setInterval(checkPending, 8000);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("storage", checkPending);
      window.removeEventListener("bm_streak_updated", handleStreakUpdated);
      document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    // Use the same server-side authority as the owner page and admin APIs.
    // NEXT_PUBLIC_ADMIN_USER_ID is build-time configuration, so a runtime
    // hosting migration alone must not hide an authorized owner's menu.
    const controller = new AbortController();
    const check = async () => {
      try {
        const response = await fetch("/api/system/admin-check", {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        });
        const allowed = response.ok && (await response.json()).isAdmin === true;
        if (!controller.signal.aborted) setIsAdmin(allowed);
      } catch {
        if (!controller.signal.aborted) setIsAdmin(false);
      }
    };
    void check();
    return () => controller.abort();
  }, []);

  const focus = useTodayFocus();
  const [browse, setBrowse] = useState(false);
  useEffect(() => { setBrowse(false); }, [focus, activeProjectId]);
  const compact = focus !== "full" && !browse;
  const renderedSections = new Set<string>();

  return (
    <div className="flex h-full flex-col" style={{ background: "var(--bm-bg2)" }}>
      <style>{NAV_ANIM_CSS}</style>
      <SidebarLogo streakDays={streakDays} />

      <nav className="flex-1 overflow-y-auto py-5" style={{ scrollbarWidth: "none" }}>
        {NAV.filter((i) => i.enabled && !i.hidden && (!compact || visibleTodayLink(i.href, focus))).map((item) => {
          // Hide the "Upgrade" nav item for users already on a paid plan.
          if (item.href === "/upgrade" && plan !== "free") return null;
          const sectionLabel = item.section && !renderedSections.has(item.section)
            ? (renderedSections.add(item.section), item.section)
            : null;

          const unlockedAt = item.unlocksAt ?? 0;
          const isProgressLocked = tasksCompleted < unlockedAt;
          if (isProgressLocked) {
            // REC 4.1: Show ALL locked items as ghost entries with progress toward unlock
            // This makes the product's feature depth visible and turns locks into reward mechanisms
            const tasksNeeded = unlockedAt - tasksCompleted;
            const progressPct = Math.min(100, Math.round((tasksCompleted / unlockedAt) * 100));
            if (rail) {
              return (
                <div key={item.href} className="mx-2 flex items-center justify-center py-[9px]" title={`${item.label}: ${tasksNeeded} more task${tasksNeeded !== 1 ? "s" : ""} to unlock`} style={{ opacity: 0.4, cursor: "default" }}>
                  <item.icon size={16} strokeWidth={1.7} style={{ color: "var(--bm-text4)" }} />
                </div>
              );
            }
            return (
              <React.Fragment key={item.href}>
                {!compact && sectionLabel && <SectionLabel label={sectionLabel} />}
                <div
                  className="mx-2 rounded-md px-4 py-[9px] select-none"
                  title={`Complete ${tasksNeeded} more task${tasksNeeded !== 1 ? "s" : ""} to unlock ${item.label}`}
                  style={{ cursor: "default", opacity: 0.45 }}
                >
                  <div className="flex items-center gap-3" style={{ color: "var(--bm-text4)" }}>
                    <item.icon size={15} strokeWidth={1.7} />
                    <span className="flex-1 truncate" style={{ fontSize: 13 }}>{item.label}</span>
                    <span style={{ fontSize: 9, color: "var(--bm-text4)", whiteSpace: "nowrap" }}>
                      {tasksNeeded} left
                    </span>
                  </div>
                  {/* Progress bar toward unlock */}
                  <div style={{ height: 2, background: "var(--bm-bg4)", borderRadius: 99, marginTop: 5, marginLeft: 24, overflow: "hidden" }}>
                    <div style={{ height: "100%", width: `${progressPct}%`, background: "var(--bm-text3)", borderRadius: 99, transition: "width 0.4s" }} />
                  </div>
                </div>
              </React.Fragment>
            );
          }
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const showLock = !!item.requiredPlan && !hasPlanAccess(plan, item.requiredPlan as Plan);
          // Page-coherence: a live signal (e.g. "2 at risk", "3 patterns")
          // overrides the item's static config badge (like "NEW") when one
          // exists for this href — see lib/crossPageSignals.ts.
          const liveBadge = crossPageBadges[item.href];
          return (
            <React.Fragment key={item.href}>
              {!compact && sectionLabel && <SectionLabel label={sectionLabel} />}
              <NavItem
                href={item.href} label={item.label} icon={item.icon as React.ElementType}
                active={active} badge={compact ? null : liveBadge ?? item.badge} showLock={showLock}
                showDot={item.showDot} reflectPending={reflectPending}
                unseenBadges={unseenBadges} onClick={onNavClick}
              />
            </React.Fragment>
          );
        })}

        {focus !== "full" && (
          <button type="button" className="mx-2 flex items-center justify-center gap-2 rounded-md"
            aria-expanded={browse} title={browse ? "Fewer tools" : "More tools"} aria-label={browse ? "Fewer tools" : "More tools"}
            style={{ width: "calc(100% - 16px)", minHeight: 44, color: "var(--bm-text2)", fontSize: 13 }}
            onClick={() => setBrowse(value => !value)}>
            <ChevronDown size={16} aria-hidden style={{ transform: browse ? "rotate(180deg)" : undefined }} />
            {!rail && (browse ? "Fewer tools" : "More tools")}
          </button>
        )}
        {isAdmin && (
          <>
            <SectionLabel label="ADMIN" />
            {rail ? (
              <Link href="/admin" title="Admin dashboard" aria-label="Admin dashboard" className="mx-2 flex items-center justify-center rounded-md py-[9px]" style={{ color: "var(--bm-text3)" }}>
                <Shield size={16} />
              </Link>
            ) : (
            <Link href="/admin"
              className="group mx-2 flex items-center justify-between gap-2 rounded-md px-4 py-[9px] text-sm transition-colors"
              style={{ color: "var(--bm-text4)" }}
            >
              <div className="flex items-center gap-3"><Shield size={16} />Dashboard</div>
              <span className="text-[9px] font-normal px-1.5 py-0.5 rounded font-mono" style={{ background: "var(--bm-bg4)", color: "var(--bm-text3)" }}>Admin</span>
            </Link>
            )}
          </>
        )}
      </nav>

      <div className="flex shrink-0 flex-col gap-2 pb-4 pt-3" style={{ borderTop: "1px solid var(--bm-border)" }}>
        {!compact && !rail && plan === "free" && (
          <div className="px-2"><AIUsageBadge /></div>
        )}

        {rail ? (
          <button onClick={toggle} title={theme === "dark" ? "Light mode" : "Dark mode"} aria-label="Toggle theme"
            className="mx-2 flex items-center justify-center rounded-md py-2 transition-colors"
            style={{ border: "none", background: "transparent", color: "var(--bm-text3)", cursor: "pointer" }}>
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        ) : (
        <button onClick={toggle}
          className="mx-2 flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors"
          style={{ border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text3)", cursor: "pointer", fontFamily: "inherit" }}
          onMouseEnter={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "var(--bm-text2)"; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "var(--bm-text3)"; }}
        >
          {theme === "dark" ? <><Sun size={13} /><span>Light mode</span></> : <><Moon size={13} /><span>Dark mode</span></>}
        </button>
        )}

        {!rail && <button onClick={() => setFounderMenuOpen((o) => !o)}
          className="mx-2 flex items-center gap-2 rounded-md px-3 py-2.5 transition-colors"
          style={{ border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text3)", cursor: "pointer", fontFamily: "inherit" }}
        >
          <Sparkles size={13} strokeWidth={1.6} style={{ color: "var(--bm-text4)", flexShrink: 0 }} />
          <span className="flex-1 text-left text-xs font-medium" style={{ color: "var(--bm-text2)" }}>Founder menu</span>
          <ChevronDown size={12} style={{ color: "var(--bm-text4)", transform: founderMenuOpen ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.15s" }} />
        </button>}

        <AnimatePresence initial={false}>
          {!rail && founderMenuOpen && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden flex flex-col gap-2">
              {plan === "free" ? (
                <Link href="/upgrade" className="no-underline block px-2">
                  <div className="px-3 py-2.5 rounded-lg cursor-pointer" style={{ border: "1px solid var(--bm-border)", background: "var(--bm-bg3)" }}>
                    <div className="flex justify-between items-center">
                      <div>
                        <div className="text-xs font-medium" style={{ color: "var(--bm-text2)" }}>Free plan</div>
                        <div className="text-[10px] mt-0.5" style={{ color: "var(--bm-text4)" }}>Unlock all features</div>
                      </div>
                      <span className="text-xs font-bold" style={{ color: "var(--bm-text2)" }}>Upgrade</span>
                    </div>
                  </div>
                </Link>
              ) : (
                <div className="px-3 py-2.5 mx-2 rounded-lg" style={{ border: "1px solid var(--bm-border)", background: "var(--bm-bg3)" }}>
                  <div className="flex items-center gap-1.5"><Sparkles size={11} style={{ color: "var(--bm-text3)" }} /><span className="text-xs font-medium" style={{ color: "var(--bm-text2)" }}>Builder plan</span></div>
                  <div className="text-[10px] mt-0.5" style={{ color: "var(--bm-text4)" }}>All features</div>
                </div>
              )}
              <Link href="/invite" className="flex items-center gap-2 px-3 py-2.5 mx-2 rounded-md transition-colors no-underline" style={{ border: "1px solid var(--bm-border)", background: "transparent", color: "var(--bm-text3)" }}>
                <Users size={13} strokeWidth={1.6} style={{ color: "var(--bm-text4)", flexShrink: 0 }} />
                <div className="flex-1">
                  <div className="text-xs font-medium leading-none" style={{ color: "var(--bm-text2)" }}>Invite a founder</div>
                  <div className="text-[9px] mt-0.5" style={{ color: "var(--bm-text4)" }}>1 month free for you both</div>
                </div>
                <ChevronRight size={11} style={{ color: "var(--bm-text4)" }} />
              </Link>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="hidden items-center justify-center gap-3 px-3 pb-1">
          <Link href="/legal/terms" className="text-[10px] transition-colors hover:underline" style={{ color: "var(--bm-text4)" }}>Terms</Link>
          <span style={{ color: "var(--bm-border)" }}>·</span>
          <Link href="/legal/privacy" className="text-[10px] transition-colors hover:underline" style={{ color: "var(--bm-text4)" }}>Privacy</Link>
        </div>

        <div className="px-0"><SidebarUser onSignOut={onSignOut} /></div>
      </div>
    </div>
  );
}

// ── Root export ───────────────────────────────────────────────────────────────
export default function Sidebar() {
  const router = useRouter();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => { setMobileOpen(false); }, [pathname]);

  async function handleSignOut() { await signOutToLogin(); }

  return (
    <>
      <button onClick={() => setMobileOpen(true)}
        className="md:hidden fixed top-3.5 left-3.5 z-[200] p-2 rounded-md transition-colors"
        style={{ background: "var(--bm-bg2)", border: "1px solid var(--bm-border)", color: "var(--bm-text2)" }}
        aria-label="Open menu"
      >
        <Menu size={18} />
      </button>

      <aside className="relative hidden h-full w-full flex-col overflow-hidden md:flex" style={{ background: "var(--bm-bg2)" }}>
        <SidebarContent onSignOut={handleSignOut} />
      </aside>

      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-[300] flex md:hidden">
            <motion.div className="absolute inset-0"
              style={{ background: "rgba(7,8,10,0.75)", backdropFilter: "blur(6px)" }}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
            />
            <motion.div className="relative z-10 w-[220px] h-full flex flex-col"
              style={{ borderRight: "1px solid var(--bm-border)" }}
              initial={{ x: -260 }} animate={{ x: 0 }} exit={{ x: -260 }}
              transition={{ type: "spring", stiffness: 300, damping: 30 }}
            >
              <SidebarContent onNavClick={() => setMobileOpen(false)} onSignOut={handleSignOut} />
            </motion.div>
            <motion.button className="absolute top-4 right-4 z-20 p-2 rounded-md text-[var(--bm-text)]"
              style={{ background: "var(--bm-bg3)" }}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)} aria-label="Close menu"
            >
              <X size={16} />
            </motion.button>
          </div>
        )}
      </AnimatePresence>
    </>
  );
            }
