"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useActiveProjectId } from "@/lib/queries";
import { createClient } from "@/lib/supabase/client";
import { clearFirstStep, loadFirstStep } from "@/lib/onboarding/firstStepStore";
import type { OnboardingFirstAction } from "@/lib/onboarding/firstAction";

/** Shows the first step chosen at onboarding, only on its own tool, for the same founder and project. */
export default function FirstStepBanner() {
  const pathname = usePathname();
  const projectId = useActiveProjectId();
  const [step, setStep] = useState<OnboardingFirstAction | null>(null);

  useEffect(() => {
    let active = true;
    setStep(null);
    if (!projectId || !loadFirstStep()) return;
    void createClient().auth.getUser().then(({ data }) => {
      const found = data.user ? loadFirstStep(data.user.id, projectId) : null;
      if (active && found && found.href === pathname) setStep(found);
    }).catch(() => {});
    return () => { active = false; };
  }, [pathname, projectId]);

  if (!step || step.projectId !== projectId || step.href !== pathname) return null;
  return (
    <aside aria-label="Your first step" style={{ maxWidth: 760, margin: "16px auto", padding: "14px 16px", border: "1px solid var(--bm-border2)", borderRadius: 10, background: "var(--bm-bg2)" }}>
      <p style={{ margin: 0, fontSize: 12, color: "var(--bm-text3)" }}>Your first step</p>
      <p style={{ margin: "4px 0", fontSize: 15, color: "var(--bm-text)" }}>{step.task}</p>
      <p style={{ margin: 0, fontSize: 13, color: "var(--bm-text2)" }}>{step.why}</p>
      <button type="button" onClick={() => { clearFirstStep(); setStep(null); }} style={{ marginTop: 8, minHeight: 44, background: "none", border: "none", padding: 0, textDecoration: "underline", cursor: "pointer", color: "var(--bm-text2)", fontSize: 13 }}>
        Dismiss
      </button>
    </aside>
  );
}
