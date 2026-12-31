"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Brain, CalendarClock, CheckCircle2, TrendingUp, TrendingDown, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { receiptProgress, type ReflectionReceipt } from "@/lib/reflectionReceipt";

export type RecordedActivity = { streak?: number; momentum?: { before: number; after: number } };

export type FollowUpReceipt =
  | { status: "saved" | "existing"; dueAt: string; measure: string }
  | { status: "unconfirmed" | "replayed" };

export function ReflectionCompletion({
  receipt, assessment, witnessed, causality, nextAction, confidenceAdjustment, followUp, activity, onToday, onOverview, footer,
}: {
  receipt: ReflectionReceipt | null;
  assessment?: string[];
  witnessed?: string;
  causality?: string;
  nextAction?: string;
  confidenceAdjustment?: { before: number; after: number; trend: "up" | "down" | "flat" | "unknown" };
  followUp: FollowUpReceipt | null;
  activity?: RecordedActivity;
  onToday: () => void;
  onOverview: () => void;
  footer?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // The application shell scrolls its main pane, not the document. Return
    // the founder to the top of the receipt after saving a long mobile form.
    const target = heading.current;
    const pane = target?.closest("main");
    if (pane) pane.scrollTop = 0;
    else window.scrollTo(0, 0);
    target?.focus({ preventScroll: true });
  }, []);
  const progress = receiptProgress(receipt);
  const suggestedNext = nextAction || progress?.suggestedStep;
  const trendIcon = confidenceAdjustment?.trend === "up" ? <TrendingUp size={12} /> : confidenceAdjustment?.trend === "down" ? <TrendingDown size={12} /> : <Minus size={12} />;
  const stableAdjustment = confidenceAdjustment && Number.isFinite(confidenceAdjustment.before) && Number.isFinite(confidenceAdjustment.after);

  return (
    <div className="mx-auto w-full min-w-0 max-w-[600px] px-3 py-4 sm:px-5 sm:py-7">
      <div className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-full border border-[var(--bm-green-bd)] bg-[var(--bm-green-dim)]">
          <CheckCircle2 size={22} aria-hidden="true" className="text-[var(--bm-green)]" />
        </div>
        <div className="min-w-0">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--bm-text3)]">Saved to your account</p>
          <h2 ref={heading} tabIndex={-1} className="mt-1 text-[24px] font-bold leading-tight text-[var(--bm-text)]">Reflection saved</h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--bm-text2)]">A record of your work, not a promise of results.</p>
        </div>
      </div>

      <div className="mt-5 space-y-3 text-left">
        {progress && (
          <Card className="rounded-[var(--r-xl)] p-4 sm:p-5">
            <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--bm-text3)]">Your progress</p>
            <h3 className="mt-2 text-lg font-bold text-[var(--bm-text)]">{progress.label}</h3>
            <p className="mt-1 text-sm leading-relaxed text-[var(--bm-text2)]">{progress.description}</p>
            {receipt?.today_action && (
              <p className="mt-3 break-words border-t border-[var(--bm-border)] pt-3 text-sm leading-relaxed text-[var(--bm-text2)] [overflow-wrap:anywhere]"><span className="font-semibold">Task:</span> {receipt.today_action}</p>
            )}
            {progress.primary && (
              <div className="mt-3 rounded-[var(--r-lg)] border border-[var(--bm-border)] bg-[var(--bm-bg3)] p-3">
                <p className="text-[12px] font-medium text-[var(--bm-text3)]">From your report · {progress.primary.label}</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--bm-text)] [overflow-wrap:anywhere]">{progress.primary.text}</p>
              </div>
            )}
            {assessment?.length ? (
              <div className="mt-3 border-t border-[var(--bm-border)] pt-3">
                <p className="text-xs font-semibold text-[var(--bm-text3)]">Evidence assessment</p>
                {assessment.map(note => <p key={note} className="mt-1 break-words text-sm leading-relaxed text-[var(--bm-text2)] [overflow-wrap:anywhere]">{note}</p>)}
              </div>
            ) : null}
            {progress.answers.length > 1 && (
              <details className="mt-3 text-sm text-[var(--bm-text2)]">
                <summary className="min-h-9 cursor-pointer py-2 font-medium text-[var(--bm-text)]">All saved answers</summary>
                <dl className="space-y-2">{progress.answers.map(a => (
                  <div key={a.label}><dt className="text-xs text-[var(--bm-text3)]">{a.label}</dt><dd className="whitespace-pre-wrap break-words leading-relaxed [overflow-wrap:anywhere]">{a.text}</dd></div>
                ))}</dl>
              </details>
            )}
          </Card>
        )}

        {suggestedNext && (
          <Card variant="insight" className="rounded-[var(--r-xl)] p-4 sm:p-5">
            <p className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--bm-intel)]"><Brain size={14} aria-hidden="true" /> Suggested next step</p>
            <p className="mt-2 break-words text-sm font-medium leading-relaxed text-[var(--bm-text)] [overflow-wrap:anywhere]">{suggestedNext}</p>
            <p className="mt-2 text-xs leading-relaxed text-[var(--bm-text3)]">A suggestion, not a scheduled task. Your next Today decision may change with new evidence.</p>
          </Card>
        )}

        {followUp && (
          <Card className="rounded-[var(--r-xl)] p-4 sm:p-5">
            <p className="flex items-center gap-2 text-sm font-semibold text-[var(--bm-text)]">
              <CalendarClock size={17} aria-hidden="true" />
              {followUp.status === "saved" ? "Follow-up saved" : followUp.status === "existing" ? "Follow-up already scheduled" : "Follow-up not confirmed"}
            </p>
            {"dueAt" in followUp ? (
              <>
                <p className="mt-2 text-sm leading-relaxed text-[var(--bm-text2)]">Check in Today after {new Date(followUp.dueAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.</p>
                <p className="mt-1 break-words text-sm text-[var(--bm-text2)] [overflow-wrap:anywhere]"><span className="font-semibold">Measure:</span> {followUp.measure}</p>
              </>
            ) : <p className="mt-2 text-sm leading-relaxed text-[var(--bm-text2)]">{followUp.status === "replayed" ? "No new reminder was requested by this retry." : "Your reflection is saved, but the reminder could not be confirmed."} Check Today before setting another reminder.</p>}
          </Card>
        )}

        {activity && (
          <details className="rounded-[var(--r-xl)] border border-[var(--bm-border)] px-3 py-2 text-sm text-[var(--bm-text2)]">
            <summary className="min-h-9 cursor-pointer py-2 font-medium text-[var(--bm-text)]">Recorded activity scores</summary>
            {activity.streak !== undefined && <p className="my-2">Current streak: <strong>{activity.streak} {activity.streak === 1 ? "day" : "days"}</strong></p>}
            {activity.momentum && <p className="my-2">Momentum: <strong>{activity.momentum.before} → {activity.momentum.after}</strong></p>}
            <p className="my-2 text-xs leading-relaxed text-[var(--bm-text3)]">These measure activity, not customer results or revenue.</p>
          </details>
        )}

        {stableAdjustment && confidenceAdjustment && (
          <Card className="rounded-[var(--r-xl)] p-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--bm-intel)]">Recommendation accuracy</p>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-lg font-bold text-[var(--bm-text2)]">{confidenceAdjustment.before}%</span>
              <span className="text-[var(--bm-text3)]">→</span>
              <span className="text-lg font-bold text-[var(--bm-text)]">{confidenceAdjustment.after}%</span>
              <span className="ml-1 flex items-center gap-1 text-xs font-medium text-[var(--bm-text3)]">{trendIcon}{confidenceAdjustment.trend === "unknown" ? "" : confidenceAdjustment.trend}</span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--bm-text2)]">The server matched this reflection to a pending recommendation. This measures recommendation accuracy, not business success.</p>
          </Card>
        )}

        {(witnessed || causality) && (
          <details className="rounded-[var(--r-xl)] border border-[var(--bm-border)] p-3 text-sm text-[var(--bm-text2)]">
            <summary className="min-h-9 cursor-pointer py-2 font-medium text-[var(--bm-text)]">Coach's interpretation</summary>
            {witnessed && <p className="mt-2 break-words leading-relaxed [overflow-wrap:anywhere]">{witnessed}</p>}
            {causality && <p className="mt-2 break-words leading-relaxed [overflow-wrap:anywhere]">{causality}</p>}
          </details>
        )}
      </div>
      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <Button fullWidth onClick={onToday}>Back to Today</Button>
        <Button variant="secondary" fullWidth onClick={onOverview}>Back to dashboard</Button>
      </div>
      {footer && <div className="mt-4">{footer}</div>}
    </div>
  );
}
