"use client";

import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ChevronDown, ChevronUp } from "lucide-react";
import type { Signal, TodayIntelligenceSummary } from "./IntelligencePanel";
import styles from "./FounderBrief.module.css";

export type BriefSummary = {
  project: string | null;
  stage: string | null;
  headline: { label: string; text: string; urgent: boolean } | null;
  secondary: string | null;
};

function clean(text: string | undefined | null): string | null {
  return text?.replace(/\s+/g, " ").trim() || null;
}

/** Existing scoped intelligence only. No estimates, invented progress, or new calls. */
export function summarizeFounderBrief(input: {
  project?: string | null;
  stage?: string | null;
  intelligence?: TodayIntelligenceSummary | null;
  lowConfidence?: boolean;
  hasContext?: boolean;
}): BriefSummary | null {
  const { intelligence, lowConfidence } = input;
  const project = clean(input.project);
  const stage = clean(input.stage);
  const signals = intelligence?.top_signals ?? [];
  const changes = (intelligence?.what_changed ?? []).map(clean).filter((s): s is string => Boolean(s));
  // Prefer a named urgent risk before changes. Low-severity observations do
  // not become warnings merely because there's spare room in the UI.
  const critical = signals.find((signal) => signal.severity === "critical" && clean(signal.title));
  const high = signals.find((signal) => signal.severity === "high" && clean(signal.title));
  const risk = critical ?? high;
  const intervention = intelligence?.cofounder_judgment?.intervention;
  const interventionReason = intervention?.should_intervene ? clean(intervention.reason) : null;
  const expected = lowConfidence ? clean(intelligence?.decision?.top_candidate?.expected_evidence) : null;
  let headline: BriefSummary["headline"] = null;
  if (risk) {
    headline = { label: critical ? "Critical risk" : "Risk to watch", text: clean(risk.title)!, urgent: Boolean(critical) };
  } else if (interventionReason) {
    headline = { label: "Needs attention", text: interventionReason, urgent: false };
  } else if (changes[0]) {
    headline = { label: "What changed", text: changes[0], urgent: false };
  } else if (expected) {
    headline = { label: "Evidence to gather", text: expected, urgent: false };
  } else if (intelligence) {
    const constraint = clean(intelligence.cofounder_judgment?.largest_constraint);
    const observation = clean(signals.find((signal) => signal.severity === "medium")?.title);
    if (constraint || observation) headline = { label: "Current signal", text: (constraint ?? observation)!, urgent: false };
  }
  const risks = signals.filter((signal: Signal) => signal.severity !== "low").length;
  const secondary = [
    changes.length ? `${changes.length} reported change${changes.length === 1 ? "" : "s"}` : null,
    risks ? `${risks} risk signal${risks === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(" · ") || null;
  if (!project && !stage && !headline && !secondary && !input.hasContext) return null;
  return { project, stage, headline, secondary };
}

/**
 * At wide content widths the decision remains dominant on the left; its brief
 * is an independent, restrained right rail. On phones one short row precedes
 * the recommendation, and disclosures always open after task and check-in.
 * Details remain mounted so existing local UI state and controls are retained.
 */
export function FounderBrief({ summary, task, details }: {
  summary: BriefSummary | null;
  task: ReactNode;
  details: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const mobile = useRef<HTMLButtonElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const scrollOnOpen = useRef(false);
  useEffect(() => {
    if (!open || !scrollOnOpen.current) return;
    scrollOnOpen.current = false;
    const heading = detailHeading.current;
    if (heading) {
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start" });
    }
  }, [open]);

  // Keep the main task subtree mounted when the optional brief arrives or
  // disappears. A late summary must not reset the focus timer or form state.
  const { headline, project, stage, secondary } = summary ?? {
    headline: null, project: null, stage: null, secondary: null,
  };
  const mobileSummary = headline ? `${headline.label}: ${headline.text}` : secondary || stage || project || "Project context";
  const desktopSummary = headline ? <><span className={styles.label}>{headline.label}</span><span className={styles.signal} title={headline.text}>{headline.text}</span></> : null;
  return (
    <div className={styles.container} data-has-brief={Boolean(summary)}>
      <div className={styles.grid}>
        {summary && <div className={styles.mobile}>
          <button
            className={styles.mobileToggle}
            ref={mobile}
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => {
              if (open) { setOpen(false); return; }
              scrollOnOpen.current = true;
              setOpen(true);
            }}
          >
            <span className={styles.mobileText}>
              <span className={styles.mobileHeading}>Founder brief{stage && headline ? ` · ${stage}` : ""}</span>
              <span className={`${styles.mobileSignal} ${headline?.urgent ? styles.urgent : ""}`} title={mobileSummary} role={headline?.urgent ? "alert" : undefined}>
                {headline?.urgent && <AlertCircle size={13} aria-hidden="true" />}{mobileSummary}
              </span>
            </span>
            <span className={styles.mobileAction}>{open ? "Hide" : "View"} {open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}</span>
          </button>
        </div>}
        <div className={styles.task}>{task}</div>
        <aside className={styles.rail} aria-label={summary ? "Founder brief" : undefined}>
          {summary && <div className={styles.desktop}>
            <div className={styles.card}>
              <h2 className={styles.heading}>Founder brief</h2>
              {(project || stage) && <p className={styles.project}>{project}{project && stage ? " · " : ""}{stage}</p>}
              {desktopSummary && <div className={`${styles.headline} ${headline?.urgent ? styles.urgent : ""}`} role={headline?.urgent ? "alert" : undefined}>{desktopSummary}</div>}
              {secondary && <p className={styles.secondary}>{secondary}</p>}
              <button type="button" className={styles.desktopToggle} aria-expanded={open} aria-controls={id} onClick={() => setOpen(v => !v)}>
                {open ? "Hide details" : "See details"}{open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
              </button>
            </div>
          </div>}
          <div id={id} hidden={Boolean(summary) && !open} className={styles.details}>
            {summary && <div className={styles.detailHeader}>
              <h2 ref={detailHeading} tabIndex={-1} className={styles.detailHeading}>Founder brief details</h2>
              <button
                type="button"
                className={styles.mobileClose}
                onClick={() => { setOpen(false); mobile.current?.focus(); mobile.current?.scrollIntoView({ block: "nearest" }); }}
              >
                Close <ChevronUp size={14} aria-hidden="true" />
              </button>
            </div>}
            {details}
          </div>
        </aside>
      </div>
    </div>
  );
}
